import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { hasErrorCode, resolveObjectPath } from "@/lib/storage/local-object-store";
import {
  CLINIC_EXPORT_TABLES,
  ClinicExportError,
  compareAscii,
  readClinicExportSnapshot,
} from "./clinic-export-snapshot";
import type {
  ClinicExportErrorCode,
  ClinicExportTable,
  StorageFileRef,
} from "./clinic-export-snapshot";
import { assertTenantContractApplied, PLATFORM_ACTOR_ROLE } from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";

export { CLINIC_EXPORT_TABLES, ClinicExportError };
export type { ClinicExportErrorCode, ClinicExportTable };

export type ClinicExportPsychologyMode = "ciphertext" | "decrypted_for_professional";

export interface ExportedFileChecksum {
  readonly path: string;
  readonly sha256: string;
  readonly byteSize: number;
}

export interface MissingExportedFile {
  readonly bucket: "documents" | "attachments";
  readonly storageKey: string;
  readonly recordId: string;
}

export interface ClinicExportManifest {
  readonly schemaVersion: "1.0";
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly exportedAt: string;
  readonly psychologyMode: ClinicExportPsychologyMode;
  readonly decryptedPsychologyProfessionalId: string | null;
  readonly tableRowCounts: Readonly<Record<string, number>>;
  readonly totalRows: number;
  readonly memberCount: number;
  readonly fileCounts: {
    readonly documents: number;
    readonly attachments: number;
    readonly total: number;
    readonly missing: number;
  };
  readonly missingFiles: readonly MissingExportedFile[];
  readonly files: readonly ExportedFileChecksum[];
}

export interface ClinicExportResult {
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly outDir: string;
  readonly totalRows: number;
  readonly totalFiles: number;
  readonly missingFilesCount: number;
  readonly psychologyMode: ClinicExportPsychologyMode;
  readonly manifestSha256: string;
  readonly auditEventId: string;
  readonly manifest: ClinicExportManifest;
}

const exportClinicInputSchema = z.object({
  slug: z.string().trim().toLowerCase().min(1, "Clinic slug is required."),
  outDir: z.string().trim().min(1, "Output directory is required."),
  documentStorageDir: z.string().trim().min(1),
  attachmentStorageDir: z.string().trim().min(1),
  decryptPsychologyFor: z.string().trim().uuid("Professional id must be a valid UUID.").optional(),
});

export type ExportClinicInput = z.input<typeof exportClinicInputSchema> & {
  readonly source: ProvisioningSource;
};

function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function assertOutputDirReady(outDir: string): Promise<void> {
  try {
    const info = await stat(outDir);
    if (!info.isDirectory()) {
      throw new ClinicExportError("OUTPUT_DIR_NOT_EMPTY");
    }
    const entries = await readdir(outDir);
    if (entries.length > 0) {
      throw new ClinicExportError("OUTPUT_DIR_NOT_EMPTY");
    }
  } catch (error: unknown) {
    if (hasErrorCode(error, "ENOENT")) {
      return;
    }
    throw error;
  }
}

async function writeExportFile(
  outDir: string,
  relativePath: string,
  content: Buffer | string,
  checksums: ExportedFileChecksum[],
): Promise<void> {
  const fullPath = join(outDir, relativePath);
  await mkdir(dirname(fullPath), { recursive: true });
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  await writeFile(fullPath, bytes);
  checksums.push({
    path: relativePath,
    sha256: sha256Hex(bytes),
    byteSize: bytes.byteLength,
  });
}

async function copyStorageFiles(
  bucket: "documents" | "attachments",
  storageDir: string,
  files: readonly StorageFileRef[],
  outDir: string,
  checksums: ExportedFileChecksum[],
  missingFiles: MissingExportedFile[],
): Promise<number> {
  const resolvedDir = resolve(storageDir);
  let copiedCount = 0;
  for (const file of files) {
    const sourcePath = resolveObjectPath(resolvedDir, file.storageKey);
    let bytes: Buffer;
    try {
      bytes = await readFile(sourcePath);
    } catch (error: unknown) {
      if (hasErrorCode(error, "ENOENT")) {
        missingFiles.push({ bucket, storageKey: file.storageKey, recordId: file.id });
        continue;
      }
      throw error;
    }
    const relativePath = `files/${bucket}/${file.storageKey}`;
    await writeExportFile(outDir, relativePath, bytes, checksums);
    copiedCount += 1;
  }
  return copiedCount;
}

/**
 * Full clinic data export for DPA Clause 10.2(b), executed with the schema owner's handle
 * (`MIGRATION_DATABASE_URL`). Exports every clinic-scoped table (with psychology ciphertext-only
 * by default), non-sensitive member metadata, referenced binary files, a deterministic
 * `manifest.json` with SHA-256 checksums, and a platform audit event `CLINIC_EXPORTED`.
 */
export async function exportClinicData(
  owner: PlatformDb,
  input: ExportClinicInput,
): Promise<ClinicExportResult> {
  const parsed = exportClinicInputSchema.parse(input);
  await assertTenantContractApplied(owner);

  const outDir = resolve(parsed.outDir);
  await assertOutputDirReady(outDir);

  const exportedAt = new Date().toISOString();
  const snapshot = await readClinicExportSnapshot(
    owner,
    parsed.slug,
    parsed.decryptPsychologyFor,
    exportedAt,
  );

  await mkdir(outDir, { recursive: true });
  const checksums: ExportedFileChecksum[] = [];
  const missingFiles: MissingExportedFile[] = [];

  await writeExportFile(
    outDir,
    "clinic.json",
    `${JSON.stringify(snapshot.clinicRow, null, 2)}\n`,
    checksums,
  );
  await writeExportFile(
    outDir,
    "members.json",
    `${JSON.stringify(snapshot.members, null, 2)}\n`,
    checksums,
  );

  const tableRowCounts: Record<string, number> = {};
  let totalRows = 1; // clinics row
  for (const tableName of CLINIC_EXPORT_TABLES) {
    const rows = snapshot.tables.get(tableName) ?? [];
    tableRowCounts[tableName] = rows.length;
    totalRows += rows.length;
    const jsonl = rows.length === 0 ? "" : `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
    await writeExportFile(outDir, `tables/${tableName}.jsonl`, jsonl, checksums);
  }

  const copiedDocuments = await copyStorageFiles(
    "documents",
    parsed.documentStorageDir,
    snapshot.documentFiles,
    outDir,
    checksums,
    missingFiles,
  );
  const copiedAttachments = await copyStorageFiles(
    "attachments",
    parsed.attachmentStorageDir,
    snapshot.attachmentFiles,
    outDir,
    checksums,
    missingFiles,
  );

  if (snapshot.decryptedPsychology !== null) {
    await writeExportFile(
      outDir,
      `psychology/${snapshot.decryptedPsychology.professionalId}.json`,
      `${JSON.stringify(snapshot.decryptedPsychology, null, 2)}\n`,
      checksums,
    );
  }

  checksums.sort((left, right) => compareAscii(left.path, right.path));

  const psychologyMode: ClinicExportPsychologyMode =
    snapshot.decryptedPsychology === null ? "ciphertext" : "decrypted_for_professional";
  const totalFiles = copiedDocuments + copiedAttachments;

  const manifest: ClinicExportManifest = {
    schemaVersion: "1.0",
    clinicId: snapshot.clinicId,
    clinicSlug: snapshot.clinicSlug,
    exportedAt,
    psychologyMode,
    decryptedPsychologyProfessionalId: snapshot.decryptedPsychology?.professionalId ?? null,
    tableRowCounts,
    totalRows,
    memberCount: snapshot.members.length,
    fileCounts: {
      documents: copiedDocuments,
      attachments: copiedAttachments,
      total: totalFiles,
      missing: missingFiles.length,
    },
    missingFiles,
    files: checksums,
  };

  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestSha256 = sha256Hex(manifestText);
  await writeFile(join(outDir, "manifest.json"), manifestText, "utf8");

  const auditEvent = await platformTransaction(owner, (tx) =>
    recordPlatformAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "CLINIC_EXPORTED",
      resourceType: "clinic",
      resourceId: snapshot.clinicId,
      metadata: {
        source: input.source,
        targetClinicId: snapshot.clinicId,
        targetClinicSlug: snapshot.clinicSlug,
        totalRows,
        totalFiles,
        psychologyMode,
        manifestSha256,
        ...(snapshot.decryptedPsychology === null
          ? {}
          : { decryptedPsychologyProfessionalId: snapshot.decryptedPsychology.professionalId }),
      },
    }),
  );

  return {
    clinicId: snapshot.clinicId,
    clinicSlug: snapshot.clinicSlug,
    outDir,
    totalRows,
    totalFiles,
    missingFilesCount: missingFiles.length,
    psychologyMode,
    manifestSha256,
    auditEventId: auditEvent.id,
    manifest,
  };
}
