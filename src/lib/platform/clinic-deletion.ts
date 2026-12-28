import { createHash } from "node:crypto";
import { access, mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { attachments, clinicalDocumentFiles, clinics } from "@/db/schema";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { objectKeyBelongsToClinic } from "@/lib/storage/clinic-object-store";
import { hasErrorCode, resolveObjectPath } from "@/lib/storage/local-object-store";
import { isValidObjectKey } from "@/lib/storage/object-store";
import { assertTenantContractApplied, PLATFORM_ACTOR_ROLE } from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";

export type ClinicDeletionErrorCode =
  | "CONFIRM_SLUG_MISMATCH"
  | "CLINIC_NOT_FOUND"
  | "CLINIC_NOT_SUSPENDED"
  | "CERTIFICATE_PATH_EXISTS"
  | "OUT_OF_SCOPE_STORAGE_KEY";

const ERROR_MESSAGES: Readonly<Record<ClinicDeletionErrorCode, string>> = {
  CONFIRM_SLUG_MISMATCH: "--confirm-slug must match --slug exactly.",
  CLINIC_NOT_FOUND: "No clinic has this slug.",
  CLINIC_NOT_SUSPENDED:
    "Clinic must be SUSPENDED before deletion. Run `clinic-admin suspend --clinic <slug>` first.",
  CERTIFICATE_PATH_EXISTS: "Certificate output file already exists; choose a new path.",
  OUT_OF_SCOPE_STORAGE_KEY: "A referenced storage key does not belong to the target clinic.",
};

export class ClinicDeletionError extends Error {
  constructor(readonly code: ClinicDeletionErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "ClinicDeletionError";
  }
}

const BACKUP_RETENTION_NOTE_PT_BR =
  "Declaração de eliminação emitida conforme a Cláusula 10 do Contrato de Tratamento de Dados " +
  "Pessoais (DPA / LGPD). Todos os dados da clínica no banco de dados de produção e os arquivos " +
  "binários referenciados (documentos PDF e anexos) foram eliminados de forma irreversível. " +
  "As cópias de segurança locais e externas pré-existentes expiram automaticamente conforme o " +
  "ciclo de retenção vigente, sem restauração dos dados eliminados, nos termos das Cláusulas " +
  "10.2(c) e 10.3 do DPA.";

const deleteClinicInputSchema = z.object({
  slug: z.string().trim().toLowerCase().min(1, "Clinic slug is required."),
  confirmSlug: z.string().trim().toLowerCase().min(1, "Confirmation slug is required."),
  certificateOut: z.string().trim().min(1, "Certificate output path is required."),
  documentStorageDir: z.string().trim().min(1),
  attachmentStorageDir: z.string().trim().min(1),
});

export type DeleteClinicInput = z.input<typeof deleteClinicInputSchema> & {
  readonly source: ProvisioningSource;
};

export interface ClinicDeletionCertificate {
  readonly schemaVersion: "1.0";
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly deletedAt: string;
  readonly deletedRowCounts: Readonly<Record<string, number>>;
  readonly deletedFilesCount: number;
  readonly missingFilesCount: number;
  readonly backupRetentionNotePtBr: string;
  readonly auditEventId: string;
  readonly certificateSha256: string;
}

export interface ClinicDeletionResult {
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly certificatePath: string;
  readonly deletedRowCounts: Readonly<Record<string, number>>;
  readonly totalDeletedRows: number;
  readonly deletedFilesCount: number;
  readonly missingFilesCount: number;
  readonly auditEventId: string;
  readonly certificateSha256: string;
  readonly certificate: ClinicDeletionCertificate;
}

const purgeResultRowSchema = z.object({
  counts: z.record(z.string(), z.coerce.number().int().nonnegative()),
});

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sortRecordKeys(
  record: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    if (value !== undefined) {
      sorted[key] = value;
    }
  }
  return sorted;
}

async function assertCertificatePathAvailable(certificatePath: string): Promise<void> {
  try {
    await access(certificatePath);
    throw new ClinicDeletionError("CERTIFICATE_PATH_EXISTS");
  } catch (error: unknown) {
    if (hasErrorCode(error, "ENOENT")) {
      return;
    }
    throw error;
  }
}

async function pruneEmptyParentDirs(filePath: string, storageRoot: string): Promise<void> {
  const rootPrefix = `${storageRoot}${sep}`;
  let current = dirname(filePath);
  while (current.startsWith(rootPrefix)) {
    try {
      await rmdir(current);
    } catch (error: unknown) {
      if (
        hasErrorCode(error, "ENOTEMPTY") ||
        hasErrorCode(error, "EEXIST") ||
        hasErrorCode(error, "ENOENT")
      ) {
        return;
      }
      throw error;
    }
    current = dirname(current);
  }
}

async function unlinkClinicObjects(
  storageDir: string,
  keys: readonly string[],
): Promise<{ readonly deleted: number; readonly missing: number }> {
  const root = resolve(storageDir);
  let deleted = 0;
  let missing = 0;
  for (const key of keys) {
    const targetPath = resolveObjectPath(root, key);
    try {
      await unlink(targetPath);
      deleted += 1;
      await pruneEmptyParentDirs(targetPath, root);
    } catch (error: unknown) {
      if (hasErrorCode(error, "ENOENT")) {
        missing += 1;
        continue;
      }
      throw error;
    }
  }
  return { deleted, missing };
}

/**
 * Verifiable irreversible deletion of a SUSPENDED clinic (DPA Clause 10.2(c)).
 * Runs strictly as `clinica_chang_owner` (`MIGRATION_DATABASE_URL`):
 * 1. Validates `--confirm-slug === --slug`, `status === 'SUSPENDED'`, and clinic-scoped file keys.
 * 2. Executes `purge_suspended_clinic(clinicId)` atomically in PostgreSQL.
 * 3. After DB commit, unlinks the clinic's exact document and attachment files from disk.
 * 4. Writes an immutable platform audit event `CLINIC_DELETED` (zero PHI) and a verifiable
 *    deletion certificate JSON with SHA-256 digest and DPA backup-retention notice.
 */
export async function deleteSuspendedClinic(
  owner: PlatformDb,
  input: DeleteClinicInput,
): Promise<ClinicDeletionResult> {
  const parsed = deleteClinicInputSchema.parse(input);
  if (parsed.slug !== parsed.confirmSlug) {
    throw new ClinicDeletionError("CONFIRM_SLUG_MISMATCH");
  }
  await assertTenantContractApplied(owner);

  const certificatePath = resolve(parsed.certificateOut);
  await assertCertificatePathAvailable(certificatePath);

  const purged = await platformTransaction(owner, async (tx) => {
    const [clinic] = await tx
      .select({ id: clinics.id, slug: clinics.slug, status: clinics.status })
      .from(clinics)
      .where(eq(clinics.slug, parsed.slug))
      .for("update")
      .limit(1);

    if (clinic === undefined) {
      throw new ClinicDeletionError("CLINIC_NOT_FOUND");
    }
    if (clinic.status !== "SUSPENDED") {
      throw new ClinicDeletionError("CLINIC_NOT_SUSPENDED");
    }

    const clinicId = parseClinicId(clinic.id);
    const documentKeys = (
      await tx
        .select({ storageKey: clinicalDocumentFiles.storageKey })
        .from(clinicalDocumentFiles)
        .where(eq(clinicalDocumentFiles.clinicId, clinicId))
        .orderBy(asc(clinicalDocumentFiles.storageKey))
    ).map((row) => row.storageKey);

    const attachmentKeys = (
      await tx
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(eq(attachments.clinicId, clinicId))
        .orderBy(asc(attachments.storageKey))
    ).map((row) => row.storageKey);

    for (const key of [...documentKeys, ...attachmentKeys]) {
      if (!isValidObjectKey(key) || !objectKeyBelongsToClinic(clinicId, key)) {
        throw new ClinicDeletionError("OUT_OF_SCOPE_STORAGE_KEY");
      }
    }

    const purgeResult = await tx.execute(
      sql`SELECT public.purge_suspended_clinic(${clinicId}::uuid) AS counts`,
    );
    const rawCounts = purgeResultRowSchema.parse(purgeResult.rows[0]).counts;
    return {
      clinicId,
      clinicSlug: clinic.slug,
      documentKeys,
      attachmentKeys,
      deletedRowCounts: sortRecordKeys(rawCounts),
    };
  });

  // Unlink binary files strictly after the database purge commits.
  const docUnlink = await unlinkClinicObjects(parsed.documentStorageDir, purged.documentKeys);
  const attUnlink = await unlinkClinicObjects(parsed.attachmentStorageDir, purged.attachmentKeys);
  const deletedFilesCount = docUnlink.deleted + attUnlink.deleted;
  const missingFilesCount = docUnlink.missing + attUnlink.missing;

  const deletedAt = new Date().toISOString();
  const certificateBody = {
    schemaVersion: "1.0" as const,
    clinicId: purged.clinicId,
    clinicSlug: purged.clinicSlug,
    deletedAt,
    deletedRowCounts: purged.deletedRowCounts,
    deletedFilesCount,
    missingFilesCount,
    backupRetentionNotePtBr: BACKUP_RETENTION_NOTE_PT_BR,
  };
  const certificateSha256 = sha256Hex(JSON.stringify(certificateBody));

  const auditEvent = await platformTransaction(owner, (tx) =>
    recordPlatformAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "CLINIC_DELETED",
      resourceType: "clinic",
      resourceId: purged.clinicId,
      metadata: {
        source: input.source,
        targetClinicId: purged.clinicId,
        targetClinicSlug: purged.clinicSlug,
        deletedRowCounts: purged.deletedRowCounts,
        deletedFilesCount,
        missingFilesCount,
        certificateSha256,
      },
    }),
  );

  const certificate: ClinicDeletionCertificate = {
    ...certificateBody,
    auditEventId: auditEvent.id,
    certificateSha256,
  };

  await mkdir(dirname(certificatePath), { recursive: true });
  await writeFile(certificatePath, `${JSON.stringify(certificate, null, 2)}\n`, "utf8");

  const totalDeletedRows = Object.values(purged.deletedRowCounts).reduce(
    (sum, count) => sum + count,
    0,
  );

  return {
    clinicId: purged.clinicId,
    clinicSlug: purged.clinicSlug,
    certificatePath,
    deletedRowCounts: purged.deletedRowCounts,
    totalDeletedRows,
    deletedFilesCount,
    missingFilesCount,
    auditEventId: auditEvent.id,
    certificateSha256,
    certificate,
  };
}
