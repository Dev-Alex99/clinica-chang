import { createHash } from "node:crypto";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { lockClinicalRecord } from "@/db/row-locks";
import { attachments, clinicalRecordImages, clinicalRecords } from "@/db/schema";
import type { ClinicalRecord } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { defaultAttachmentStorage } from "@/lib/attachments/attachment-service";
import type { AttachmentStorage } from "@/lib/attachments/attachment-service";
import { matchesFileSignature } from "@/lib/attachments/file-signature";
import { withoutImageMetadata } from "@/lib/attachments/image-metadata";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openEncounterChart } from "@/lib/clinical/chart-access";
import type { PatientChart } from "@/lib/clinical/chart-access";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
} from "@/lib/clinical/clinical-errors";
import { recordAccessDenied, resolveActorRole } from "@/lib/documents/document-issuer";
import { clinicObjectKey } from "@/lib/storage/clinic-object-store";
import {
  ReportImageNotFoundError,
  ReportImagesChangedError,
  ReportImageValidationError,
} from "./report-image-errors";
import {
  arrangeReportImagesSchema,
  clinicalRecordIdParamSchema,
  isReportImageMimeType,
  MAX_REPORT_IMAGES_PER_RECORD,
  MAX_REPORT_IMAGES_PER_UPLOAD,
  MAX_REPORT_PDF_IMAGES,
  REPORT_IMAGE_MAX_BYTES,
  reportImageIdParamSchema,
} from "./report-image-schemas";
import type {
  ArrangeReportImagesInput,
  ReportImageDto,
  ReportImageMimeType,
  ReportImagesDto,
  ReportImageUpload,
} from "./report-image-schemas";

/**
 * The images of a clinical record's report (spec 04, D8): uploaded several at a time, ordered,
 * captioned and chosen for the laudo PDF by the record's doctor, through the patient's chart, until
 * the signature freezes them (409 here, and the trigger of `clinical_record_images` in the base).
 * An image removed from a draft keeps its row, marked, out of the report (review N4). The secretary
 * never reads them (`ultrasound_reports:read` is the doctor's).
 */

const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png" } as const;
/** Moves every position out of the 1..40 range before writing the new order, so no two rows collide. */
const POSITION_SHIFT = 1000;

interface OpenedRecord {
  readonly record: ClinicalRecord;
  readonly chart: PatientChart;
}

async function authorize(
  scope: TenantScope,
  actor: AuthActor,
  action: "read" | "create" | "update",
  clinicalRecordId: string,
  clientMeta: RequestClientMetadata,
): Promise<void> {
  try {
    assertAuthorized(actor, "ultrasound_reports", action);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        scope,
        actor,
        "clinical_record_image",
        clinicalRecordId,
        null,
        clientMeta,
        `Denied ${action} on report images`,
      );
    }
    throw error;
  }
}

/** The record (404 for another clinic's or patient's) and its patient's chart, opened through its encounter. */
async function openRecord(
  tx: TenantTx,
  actor: AuthActor,
  record: ClinicalRecord | null | undefined,
  clinicalRecordId: string,
): Promise<OpenedRecord> {
  if (record === null || record === undefined) {
    throw new ClinicalRecordNotFoundError(clinicalRecordId);
  }
  const chart = await openEncounterChart(tx, actor, record.encounterId);
  if (chart?.patientId !== record.patientId) {
    throw new ClinicalRecordNotFoundError(clinicalRecordId);
  }
  return { record, chart };
}

/** A draft of the actor's own (409 once signed, 403 for another doctor's record). */
function assertEditable(actor: AuthActor, record: ClinicalRecord): void {
  if (record.status === "SIGNED") {
    throw new ClinicalRecordImmutableError(record.id);
  }
  assertAuthorized(actor, "ultrasound_reports", "update", {
    recordStatus: record.status,
    recordOwnerProfessionalId: record.professionalId,
  });
}

async function selectImages(tx: TenantTx, clinicalRecordId: string): Promise<ReportImageDto[]> {
  const rows = await tx
    .select({
      id: clinicalRecordImages.id,
      attachmentId: clinicalRecordImages.attachmentId,
      position: clinicalRecordImages.position,
      caption: clinicalRecordImages.caption,
      includeInReport: clinicalRecordImages.includeInReport,
      fileName: attachments.fileName,
      mimeType: attachments.mimeType,
      sizeBytes: attachments.sizeBytes,
      createdAt: clinicalRecordImages.createdAt,
    })
    .from(clinicalRecordImages)
    .innerJoin(attachments, eq(attachments.id, clinicalRecordImages.attachmentId))
    .where(
      and(
        eq(clinicalRecordImages.clinicalRecordId, clinicalRecordId),
        isNull(clinicalRecordImages.removedAt),
      ),
    )
    .orderBy(asc(clinicalRecordImages.position));
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

async function imagesDto(
  tx: TenantTx,
  record: ClinicalRecord,
  images: readonly ReportImageDto[],
): Promise<ReportImagesDto> {
  const removed = await tx
    .select({ attachmentId: clinicalRecordImages.attachmentId })
    .from(clinicalRecordImages)
    .where(
      and(
        eq(clinicalRecordImages.clinicalRecordId, record.id),
        isNotNull(clinicalRecordImages.removedAt),
      ),
    )
    .orderBy(asc(clinicalRecordImages.removedAt));
  return {
    clinicalRecordId: record.id,
    frozen: record.status === "SIGNED",
    maxReportImages: MAX_REPORT_PDF_IMAGES,
    images,
    removedAttachmentIds: removed.map((row) => row.attachmentId),
  };
}

/** The report's images, not removed, renumbered 1..n in `orderedIds` order (every one of them, once). */
async function writePositions(
  tx: TenantTx,
  clinicalRecordId: string,
  orderedIds: readonly string[],
): Promise<void> {
  const active = and(
    eq(clinicalRecordImages.clinicalRecordId, clinicalRecordId),
    isNull(clinicalRecordImages.removedAt),
  );
  await tx
    .update(clinicalRecordImages)
    .set({ position: sql`${clinicalRecordImages.position} + ${POSITION_SHIFT}` })
    .where(active);
  for (const [index, id] of orderedIds.entries()) {
    await tx
      .update(clinicalRecordImages)
      .set({ position: index + 1 })
      .where(eq(clinicalRecordImages.id, id));
  }
}

/** Commits an ACCESS_DENIED for a refusal met inside the transaction, which rolled it back. */
async function auditRefusalAfterRollback<T>(
  scope: TenantScope,
  actor: AuthActor,
  clinicalRecordId: string,
  clientMeta: RequestClientMetadata,
  work: Promise<T>,
): Promise<T> {
  try {
    return await work;
  } catch (error: unknown) {
    if (error instanceof AuthorizationError && error.code !== "CHART_ACCESS_REASON_REQUIRED") {
      await recordAccessDenied(
        scope,
        actor,
        "clinical_record_image",
        clinicalRecordId,
        null,
        clientMeta,
        "Denied update on report images",
      );
    }
    throw error;
  }
}

interface ValidUpload {
  readonly file: ReportImageUpload;
  readonly mimeType: ReportImageMimeType;
}

function validateUploads(files: readonly ReportImageUpload[]): readonly ValidUpload[] {
  if (files.length === 0 || files.length > MAX_REPORT_IMAGES_PER_UPLOAD) {
    throw new ReportImageValidationError(
      "REPORT_IMAGE_LIMIT",
      `Envie de 1 a ${String(MAX_REPORT_IMAGES_PER_UPLOAD)} imagens por vez.`,
    );
  }
  return files.map((file) => {
    const { mimeType } = file;
    if (!isReportImageMimeType(mimeType) || !matchesFileSignature(file.data, mimeType)) {
      throw new ReportImageValidationError("REPORT_IMAGE_INVALID", "Envie imagens JPEG ou PNG.");
    }
    if (file.data.byteLength > REPORT_IMAGE_MAX_BYTES) {
      throw new ReportImageValidationError(
        "REPORT_IMAGE_LIMIT",
        "Cada imagem do laudo deve ter no máximo 1 MB. Reduza a resolução e envie novamente.",
      );
    }
    // EXIF/GPS never reaches storage, whatever the browser did (review N15).
    const data = withoutImageMetadata(file.data, mimeType);
    if (data === null) {
      throw new ReportImageValidationError("REPORT_IMAGE_INVALID", "Envie imagens JPEG ou PNG.");
    }
    return { file: { ...file, data }, mimeType };
  });
}

function sanitizeFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? "imagem";
  const cleaned = base.replace(/[^\w.\-() ]+/g, "_").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "imagem";
}

/** Lists the report's images in order (`ATTACHMENT_LISTED`, through the chart). */
export async function listReportImages(
  scope: TenantScope,
  actor: AuthActor,
  clinicalRecordId: string,
  clientMeta: RequestClientMetadata,
): Promise<ReportImagesDto> {
  const recordId = clinicalRecordIdParamSchema.parse(clinicalRecordId);
  await authorize(scope, actor, "read", recordId, clientMeta);
  return scope.run(async (tx) => {
    const [row] = await tx
      .select()
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .limit(1);
    const { record, chart } = await openRecord(tx, actor, row, recordId);
    const images = await selectImages(tx, recordId);
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ATTACHMENT_LISTED",
      resourceType: "clinical_record_image",
      resourceId: recordId,
      patientId: record.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        clinicalRecordId: recordId,
        resultCount: images.length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return imagesDto(tx, record, images);
  });
}

/**
 * Adds several images at once after the record's last one; while the PDF has room they are chosen
 * for it. The files are stored first; the rows and one `CLINICAL_RECORD_IMAGE_ADDED` per image are
 * written under the record's lock, and a refused write removes the stored files.
 */
export async function addReportImages(
  scope: TenantScope,
  actor: AuthActor,
  clinicalRecordId: string,
  files: readonly ReportImageUpload[],
  clientMeta: RequestClientMetadata,
  storage: AttachmentStorage = defaultAttachmentStorage,
): Promise<readonly ReportImageDto[]> {
  const recordId = clinicalRecordIdParamSchema.parse(clinicalRecordId);
  await authorize(scope, actor, "create", recordId, clientMeta);
  const uploads = validateUploads(files);

  // Fail fast before storing anything; the write below checks again under the lock.
  await auditRefusalAfterRollback(
    scope,
    actor,
    recordId,
    clientMeta,
    scope.run(async (tx) => {
      const [row] = await tx
        .select()
        .from(clinicalRecords)
        .where(eq(clinicalRecords.id, recordId))
        .limit(1);
      const { record } = await openRecord(tx, actor, row, recordId);
      assertEditable(actor, record);
    }),
  );

  const stored = uploads.map(({ file, mimeType }) => {
    const attachmentId = generateUuidV7();
    return {
      attachmentId,
      file,
      mimeType,
      storageKey: clinicObjectKey(
        scope.clinicId,
        `ultrasound_image/${attachmentId}.${EXTENSIONS[mimeType]}`,
      ),
      sha256: createHash("sha256").update(file.data).digest("hex"),
    };
  });
  try {
    for (const item of stored) {
      await storage.putObject(item.storageKey, item.file.data, item.mimeType);
    }

    return await auditRefusalAfterRollback(
      scope,
      actor,
      recordId,
      clientMeta,
      scope.run(async (tx) => {
        const { record, chart } = await openRecord(
          tx,
          actor,
          await lockClinicalRecord(tx, recordId),
          recordId,
        );
        assertEditable(actor, record);
        const existing = await tx
          .select({
            position: clinicalRecordImages.position,
            includeInReport: clinicalRecordImages.includeInReport,
          })
          .from(clinicalRecordImages)
          .where(
            and(
              eq(clinicalRecordImages.clinicalRecordId, recordId),
              isNull(clinicalRecordImages.removedAt),
            ),
          );
        if (existing.length + stored.length > MAX_REPORT_IMAGES_PER_RECORD) {
          throw new ReportImageValidationError(
            "REPORT_IMAGE_LIMIT",
            `Um laudo comporta no máximo ${String(MAX_REPORT_IMAGES_PER_RECORD)} imagens.`,
          );
        }
        const lastPosition = existing.reduce((max, image) => Math.max(max, image.position), 0);
        let included = existing.filter((image) => image.includeInReport).length;

        for (const [index, item] of stored.entries()) {
          await tx.insert(attachments).values({
            id: item.attachmentId,
            patientId: chart.patientId,
            encounterId: record.encounterId,
            clinicalRecordId: recordId,
            category: "ULTRASOUND_IMAGE",
            fileName: sanitizeFileName(item.file.fileName),
            mimeType: item.mimeType,
            sizeBytes: item.file.data.byteLength,
            storageBucket: storage.bucketName,
            storageKey: item.storageKey,
            sha256Checksum: item.sha256,
            uploadedBy: actor.userId,
          });
          const includeInReport = included < MAX_REPORT_PDF_IMAGES;
          included += includeInReport ? 1 : 0;
          const imageId = generateUuidV7();
          const position = lastPosition + index + 1;
          await tx.insert(clinicalRecordImages).values({
            id: imageId,
            clinicalRecordId: recordId,
            patientId: chart.patientId,
            attachmentId: item.attachmentId,
            position,
            includeInReport,
            addedByUserId: actor.userId,
          });
          await recordAuditEvent(tx, {
            actorId: actor.userId,
            actorRole: resolveActorRole(actor),
            action: "CLINICAL_RECORD_IMAGE_ADDED",
            resourceType: "clinical_record_image",
            resourceId: imageId,
            patientId: chart.patientId,
            ipAddress: clientMeta.ipAddress,
            userAgent: clientMeta.userAgent,
            metadata: {
              clinicalRecordId: recordId,
              attachmentId: item.attachmentId,
              position,
              includeInReport,
              mimeType: item.mimeType,
              sizeBytes: item.file.data.byteLength,
              sha256Checksum: item.sha256,
              ...chartAccessAuditMetadata(chart),
            },
          });
        }
        const added = new Set(stored.map((item) => item.attachmentId));
        return (await selectImages(tx, recordId)).filter((image) => added.has(image.attachmentId));
      }),
    );
  } catch (error: unknown) {
    for (const item of stored) {
      await storage.deleteObject(item.storageKey).catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Writes the whole arrangement of the report's images: their order, captions and the choice for the
 * PDF (at most {@link MAX_REPORT_PDF_IMAGES}). It must name every image of the record once; one added
 * meanwhile is a 409. Audited as `CLINICAL_RECORD_IMAGES_REORDERED`, without the captions.
 */
export async function arrangeReportImages(
  scope: TenantScope,
  actor: AuthActor,
  clinicalRecordId: string,
  input: ArrangeReportImagesInput,
  clientMeta: RequestClientMetadata,
): Promise<ReportImagesDto> {
  const recordId = clinicalRecordIdParamSchema.parse(clinicalRecordId);
  const parsed = arrangeReportImagesSchema.parse(input);
  await authorize(scope, actor, "update", recordId, clientMeta);

  return auditRefusalAfterRollback(
    scope,
    actor,
    recordId,
    clientMeta,
    scope.run(async (tx) => {
      const { record, chart } = await openRecord(
        tx,
        actor,
        await lockClinicalRecord(tx, recordId),
        recordId,
      );
      assertEditable(actor, record);
      const current = await tx
        .select({ id: clinicalRecordImages.id })
        .from(clinicalRecordImages)
        .where(
          and(
            eq(clinicalRecordImages.clinicalRecordId, recordId),
            isNull(clinicalRecordImages.removedAt),
          ),
        );
      const named = new Set(parsed.images.map((image) => image.id));
      if (
        current.length !== parsed.images.length ||
        current.some((image) => !named.has(image.id))
      ) {
        throw new ReportImagesChangedError(recordId);
      }

      const updatedAt = new Date();
      await writePositions(
        tx,
        recordId,
        parsed.images.map((image) => image.id),
      );
      for (const image of parsed.images) {
        await tx
          .update(clinicalRecordImages)
          .set({ caption: image.caption, includeInReport: image.includeInReport, updatedAt })
          .where(eq(clinicalRecordImages.id, image.id));
      }
      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "CLINICAL_RECORD_IMAGES_REORDERED",
        resourceType: "clinical_record_image",
        resourceId: recordId,
        patientId: chart.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          clinicalRecordId: recordId,
          imageCount: parsed.images.length,
          includedCount: parsed.images.filter((image) => image.includeInReport).length,
          captionedCount: parsed.images.filter((image) => image.caption !== null).length,
          ...chartAccessAuditMetadata(chart),
        },
      });
      return imagesDto(tx, record, await selectImages(tx, recordId));
    }),
  );
}

/**
 * Removes one image from a draft's report (review N4): its row stays, marked removed and out of the
 * PDF, and the images after it close up the order. Its file stays in the chart, since attachments
 * are never deleted. Audited as `CLINICAL_RECORD_IMAGE_REMOVED`; an image already removed (another
 * window) is a 409, one of another record a 404.
 */
export async function removeReportImage(
  scope: TenantScope,
  actor: AuthActor,
  clinicalRecordId: string,
  imageId: string,
  clientMeta: RequestClientMetadata,
): Promise<ReportImagesDto> {
  const recordId = clinicalRecordIdParamSchema.parse(clinicalRecordId);
  const parsedImageId = reportImageIdParamSchema.parse(imageId);
  await authorize(scope, actor, "update", recordId, clientMeta);

  return auditRefusalAfterRollback(
    scope,
    actor,
    recordId,
    clientMeta,
    scope.run(async (tx) => {
      const { record, chart } = await openRecord(
        tx,
        actor,
        await lockClinicalRecord(tx, recordId),
        recordId,
      );
      assertEditable(actor, record);
      const [image] = await tx
        .select({
          id: clinicalRecordImages.id,
          attachmentId: clinicalRecordImages.attachmentId,
          removedAt: clinicalRecordImages.removedAt,
        })
        .from(clinicalRecordImages)
        .where(
          and(
            eq(clinicalRecordImages.id, parsedImageId),
            eq(clinicalRecordImages.clinicalRecordId, recordId),
          ),
        )
        .limit(1);
      if (image === undefined) {
        throw new ReportImageNotFoundError(parsedImageId);
      }
      if (image.removedAt !== null) {
        throw new ReportImagesChangedError(recordId);
      }

      const removedAt = new Date();
      await tx
        .update(clinicalRecordImages)
        .set({
          removedAt,
          removedByUserId: actor.userId,
          includeInReport: false,
          updatedAt: removedAt,
        })
        .where(eq(clinicalRecordImages.id, image.id));
      const remaining = await selectImages(tx, recordId);
      await writePositions(
        tx,
        recordId,
        remaining.map((item) => item.id),
      );
      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "CLINICAL_RECORD_IMAGE_REMOVED",
        resourceType: "clinical_record_image",
        resourceId: image.id,
        patientId: chart.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          clinicalRecordId: recordId,
          attachmentId: image.attachmentId,
          remainingCount: remaining.length,
          ...chartAccessAuditMetadata(chart),
        },
      });
      return imagesDto(tx, record, await selectImages(tx, recordId));
    }),
  );
}
