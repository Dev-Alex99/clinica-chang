import { createHash } from "node:crypto";
import { unlink } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { attachments, clinicalRecords, encounters, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { matchesFileSignature } from "@/lib/attachments/file-signature";
import type { Attachment } from "@/db/schema";
import { ATTACHMENT_CATEGORIES } from "@/db/schema/enums";
import type { AttachmentCategory } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import {
  chartAccessAuditMetadata,
  openEncounterChart,
  openPatientChart,
} from "@/lib/clinical/chart-access";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { assertObjectKeyBelongsToClinic, clinicObjectKey } from "@/lib/storage/clinic-object-store";
import {
  ATTACHMENT_BUCKET_NAME,
  resolveAttachmentStorageDir,
} from "@/lib/storage/attachment-object-store";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import type { LocalObjectStoreFs } from "@/lib/storage/local-object-store";

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export const MAX_ATTACHMENT_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

const MIME_TO_EXTENSION: Readonly<Record<AllowedAttachmentMimeType, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/** `<category>/<uuid>.<ext>`, under `clinics/<clinicId>/` since multi-tenancy (legacy keys stay valid). */
const SAFE_STORAGE_KEY_REGEX = /^(clinics\/[0-9a-f-]{36}\/)?[a-z0-9_-]+\/[0-9a-f-]+\.[a-z0-9]+$/;

/**
 * Storage abstraction designed for seamless migration from local filesystem
 * to AWS S3 (`sa-east-1`, SSE-KMS) without changing service or route code.
 */
export interface AttachmentStorage {
  readonly bucketName: string;
  putObject(key: string, data: Uint8Array, contentType: string): Promise<void>;
  getObject(key: string): Promise<Uint8Array>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Local filesystem adapter under `storage/attachments/` with strict
 * path-traversal protection, UUID-only object keys, and atomic write-once
 * publishing via `LocalFilesystemObjectStore.putImmutable`.
 */
export class LocalFilesystemAttachmentStorage implements AttachmentStorage {
  public readonly bucketName: string;
  private readonly baseDir: string;
  private readonly objectStore: LocalFilesystemObjectStore;

  constructor(
    baseDir: string = resolveAttachmentStorageDir(),
    bucketName: string = ATTACHMENT_BUCKET_NAME,
    fsOps?: Partial<LocalObjectStoreFs>,
  ) {
    this.baseDir = resolve(baseDir);
    this.bucketName = bucketName;
    this.objectStore = new LocalFilesystemObjectStore(this.baseDir, this.bucketName, fsOps);
  }

  private resolveSafePath(key: string): string {
    if (!SAFE_STORAGE_KEY_REGEX.test(key) || key.includes("..") || key.includes("\0")) {
      throw new AttachmentValidationError("Chave de armazenamento inválida.");
    }

    const fullPath = resolve(this.baseDir, key);
    const normalizedBase = this.baseDir.endsWith(sep) ? this.baseDir : `${this.baseDir}${sep}`;
    if (!fullPath.startsWith(normalizedBase)) {
      throw new AttachmentValidationError("Tentativa de acesso fora do diretório permitido.");
    }

    return fullPath;
  }

  public async putObject(key: string, data: Uint8Array, contentType: string): Promise<void> {
    this.resolveSafePath(key);
    await this.objectStore.putImmutable(key, data, contentType);
  }

  public async getObject(key: string): Promise<Uint8Array> {
    this.resolveSafePath(key);
    return this.objectStore.get(key);
  }

  public async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await unlink(targetPath);
  }
}

export const defaultAttachmentStorage: AttachmentStorage = new LocalFilesystemAttachmentStorage();

export const listAttachmentsFilterSchema = z.object({
  patientId: z.string().uuid("ID de paciente inválido.").optional(),
  encounterId: z.string().uuid("ID de atendimento inválido.").optional(),
});

export type ListAttachmentsFilter = z.input<typeof listAttachmentsFilterSchema>;

export const uploadAttachmentMetadataSchema = z.object({
  patientId: z.string().uuid("ID de paciente inválido."),
  encounterId: z.string().uuid("ID de atendimento inválido.").optional(),
  clinicalRecordId: z.string().uuid("ID de prontuário inválido.").optional(),
  category: z.enum(ATTACHMENT_CATEGORIES).default("ULTRASOUND_IMAGE"),
  fileName: z.string().trim().min(1, "Nome do arquivo obrigatório.").max(255),
  mimeType: z.enum(ALLOWED_ATTACHMENT_MIME_TYPES),
});

export type UploadAttachmentInput = {
  readonly patientId: string;
  readonly encounterId?: string | undefined;
  readonly clinicalRecordId?: string | undefined;
  readonly category?: AttachmentCategory | undefined;
  readonly fileName: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
};

export const attachmentIdParamSchema = z.string().uuid("ID de anexo inválido.");

export class AttachmentValidationError extends Error {
  public readonly statusCode = 400 as const;
  public readonly code = "ATTACHMENT_INVALID" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string) {
    super(userMessagePtBr);
    this.name = "AttachmentValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class AttachmentTooLargeError extends Error {
  public readonly statusCode = 413 as const;
  public readonly code = "ATTACHMENT_TOO_LARGE" as const;
  public readonly userMessagePtBr = "O arquivo excede o tamanho máximo permitido de 15 MB.";

  constructor() {
    super(`Attachment exceeds max size of ${MAX_ATTACHMENT_SIZE_BYTES} bytes`);
    this.name = "AttachmentTooLargeError";
  }
}

export class AttachmentUnsupportedMediaTypeError extends Error {
  public readonly statusCode = 415 as const;
  public readonly code = "UNSUPPORTED_MEDIA_TYPE" as const;
  public readonly userMessagePtBr =
    "Tipo de arquivo não suportado. Utilize JPEG, PNG, WebP ou PDF.";

  constructor(mimeType: string) {
    super(`Unsupported attachment MIME type: ${mimeType}`);
    this.name = "AttachmentUnsupportedMediaTypeError";
  }
}

export class AttachmentNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ATTACHMENT_NOT_FOUND" as const;
  public readonly attachmentId: string;
  public readonly userMessagePtBr = "Anexo não encontrado.";

  constructor(attachmentId: string) {
    super(`Attachment ${attachmentId} not found`);
    this.name = "AttachmentNotFoundError";
    this.attachmentId = attachmentId;
  }
}

export class AttachmentPatientNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "PATIENT_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Paciente não encontrado.";

  constructor(patientId: string) {
    super(`Patient ${patientId} not found`);
    this.name = "AttachmentPatientNotFoundError";
  }
}

export interface DownloadedAttachment {
  readonly attachment: Attachment;
  readonly data: Uint8Array;
  readonly safeFileName: string;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function sanitizeDisplayFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? "anexo";
  const cleaned = base.replace(/[^\w.\-() ]+/g, "_").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "anexo";
}

function isAllowedMimeType(mimeType: string): mimeType is AllowedAttachmentMimeType {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mimeType);
}

/** Commits the ACCESS_DENIED audit in its own transaction, so it survives the error that follows. */
async function recordAccessDenied(
  scope: TenantScope,
  actor: AuthActor,
  resourceId: string | null,
  patientId: string | null,
  clientMeta: RequestClientMetadata,
  reason: string,
): Promise<void> {
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: "attachments",
      resourceId,
      patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reason },
    }),
  );
}

/**
 * Lists attachments filtered by optional `patientId` and/or `encounterId`.
 * Restricted to authorized physicians (`ultrasound_reports:read`) with fail-closed audit.
 */
export async function listAttachments(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListAttachmentsFilter,
  clientMeta: RequestClientMetadata,
): Promise<readonly Attachment[]> {
  const parsedFilters = listAttachmentsFilterSchema.parse(filters);

  try {
    assertAuthorized(actor, "ultrasound_reports", "read");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        null,
        parsedFilters.patientId ?? null,
        clientMeta,
        "Denied read on attachments",
      );
    }
    throw error;
  }

  const conditions: SQL[] = [];
  if (parsedFilters.patientId !== undefined) {
    conditions.push(eq(attachments.patientId, parsedFilters.patientId));
  }
  if (parsedFilters.encounterId !== undefined) {
    conditions.push(eq(attachments.encounterId, parsedFilters.encounterId));
  }

  return scope.run(async (tx) => {
    // One patient's files, through the chart (spec 03, ticket 20); no filter lists nothing.
    const chart =
      parsedFilters.patientId !== undefined
        ? await openPatientChart(tx, actor, parsedFilters.patientId)
        : parsedFilters.encounterId !== undefined
          ? await openEncounterChart(tx, actor, parsedFilters.encounterId)
          : undefined;
    if (chart === undefined) {
      return [];
    }
    const rows = await tx
      .select()
      .from(attachments)
      .where(and(eq(attachments.patientId, chart.patientId), ...conditions))
      .orderBy(desc(attachments.createdAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ATTACHMENT_LISTED",
      resourceType: "attachments",
      resourceId: null,
      patientId: parsedFilters.patientId ?? null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId: parsedFilters.encounterId ?? null,
        resultCount: rows.length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return rows;
  });
}

/**
 * Validates, hashes (SHA-256), persists to storage, records metadata in PostgreSQL,
 * and writes a fail-closed `ATTACHMENT_UPLOADED` audit event.
 */
export async function uploadAttachment(
  scope: TenantScope,
  actor: AuthActor,
  input: UploadAttachmentInput,
  clientMeta: RequestClientMetadata,
  storage: AttachmentStorage = defaultAttachmentStorage,
): Promise<Attachment> {
  try {
    assertAuthorized(actor, "ultrasound_reports", "create");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        null,
        null,
        clientMeta,
        "Denied upload on attachments",
      );
    }
    throw error;
  }

  if (!isAllowedMimeType(input.mimeType)) {
    throw new AttachmentUnsupportedMediaTypeError(input.mimeType);
  }

  if (input.data.byteLength <= 0) {
    throw new AttachmentValidationError("O arquivo enviado está vazio.");
  }

  if (input.data.byteLength > MAX_ATTACHMENT_SIZE_BYTES) {
    throw new AttachmentTooLargeError();
  }

  if (!matchesFileSignature(input.data, input.mimeType)) {
    throw new AttachmentValidationError("O conteúdo do arquivo não corresponde ao tipo informado.");
  }

  const parsedMeta = uploadAttachmentMetadataSchema.parse({
    patientId: input.patientId,
    ...(input.encounterId !== undefined ? { encounterId: input.encounterId } : {}),
    ...(input.clinicalRecordId !== undefined ? { clinicalRecordId: input.clinicalRecordId } : {}),
    category: input.category ?? "ULTRASOUND_IMAGE",
    fileName: sanitizeDisplayFileName(input.fileName),
    mimeType: input.mimeType,
  });

  // The chart is opened before the file is stored; the row below is filed under it.
  const chart = await scope.run(async (tx) => {
    const [patientRow] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, parsedMeta.patientId))
      .limit(1);

    if (patientRow === undefined) {
      throw new AttachmentPatientNotFoundError(parsedMeta.patientId);
    }
    const opened = await openPatientChart(tx, actor, parsedMeta.patientId);

    // Never allow a file to be linked to another patient's encounter or record.
    if (parsedMeta.encounterId !== undefined) {
      const [linked] = await tx
        .select({ patientId: encounters.patientId })
        .from(encounters)
        .where(eq(encounters.id, parsedMeta.encounterId))
        .limit(1);
      if (linked?.patientId !== parsedMeta.patientId) {
        throw new AttachmentValidationError(
          "O atendimento informado não pertence a este paciente.",
        );
      }
    }

    if (parsedMeta.clinicalRecordId !== undefined) {
      const [linked] = await tx
        .select({ patientId: clinicalRecords.patientId })
        .from(clinicalRecords)
        .where(eq(clinicalRecords.id, parsedMeta.clinicalRecordId))
        .limit(1);
      if (linked?.patientId !== parsedMeta.patientId) {
        throw new AttachmentValidationError("O prontuário informado não pertence a este paciente.");
      }
    }
    return opened;
  });

  const attachmentId = generateUuidV7();
  const ext = MIME_TO_EXTENSION[parsedMeta.mimeType];
  const categoryDir = parsedMeta.category.toLowerCase();
  const storageKey = clinicObjectKey(scope.clinicId, `${categoryDir}/${attachmentId}.${ext}`);
  const sha256Checksum = createHash("sha256").update(input.data).digest("hex");

  await storage.putObject(storageKey, input.data, parsedMeta.mimeType);

  try {
    return await scope.run(async (tx) => {
      const [created] = await tx
        .insert(attachments)
        .values({
          id: attachmentId,
          patientId: chart.patientId,
          encounterId: parsedMeta.encounterId ?? null,
          clinicalRecordId: parsedMeta.clinicalRecordId ?? null,
          category: parsedMeta.category,
          fileName: parsedMeta.fileName,
          mimeType: parsedMeta.mimeType,
          sizeBytes: input.data.byteLength,
          storageBucket: storage.bucketName,
          storageKey,
          sha256Checksum,
          uploadedBy: actor.userId,
        })
        .returning();

      if (created === undefined) {
        throw new Error("Attachment insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ATTACHMENT_UPLOADED",
        resourceType: "attachments",
        resourceId: created.id,
        patientId: created.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          category: created.category,
          mimeType: created.mimeType,
          sizeBytes: created.sizeBytes,
          sha256Checksum: created.sha256Checksum,
        },
      });

      return created;
    });
  } catch (error: unknown) {
    // Clean up orphaned object if DB transaction or audit failed
    await storage.deleteObject(storageKey).catch(() => undefined);
    throw error;
  }
}

/**
 * Downloads an attachment binary after verifying RBAC (`ultrasound_reports:export`)
 * and recording a fail-closed `ATTACHMENT_DOWNLOADED` audit event.
 */
export async function downloadAttachment(
  scope: TenantScope,
  actor: AuthActor,
  attachmentId: string,
  clientMeta: RequestClientMetadata,
  storage: AttachmentStorage = defaultAttachmentStorage,
): Promise<DownloadedAttachment> {
  const validAttachmentId = attachmentIdParamSchema.parse(attachmentId);

  const [row] = await scope.run((tx) =>
    tx.select().from(attachments).where(eq(attachments.id, validAttachmentId)).limit(1),
  );

  if (row === undefined) {
    throw new AttachmentNotFoundError(validAttachmentId);
  }

  try {
    assertAuthorized(actor, "ultrasound_reports", "export");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        row.id,
        row.patientId,
        clientMeta,
        "Denied download on attachment",
      );
    }
    throw error;
  }

  // A row may only name an object of its own clinic (or, for clinic nº 1, a legacy key).
  assertObjectKeyBelongsToClinic(scope.clinicId, row.storageKey);
  const data = await scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, row.patientId);
    const bytes = await storage.getObject(row.storageKey);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ATTACHMENT_DOWNLOADED",
      resourceType: "attachments",
      resourceId: row.id,
      patientId: row.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        category: row.category,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        sha256Checksum: row.sha256Checksum,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return bytes;
  });

  return {
    attachment: row,
    data,
    safeFileName: sanitizeDisplayFileName(row.fileName),
  };
}
