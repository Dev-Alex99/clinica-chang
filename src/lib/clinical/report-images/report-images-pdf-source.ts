import { and, asc, eq, isNull } from "drizzle-orm";
import { lockClinicalRecord } from "@/db/row-locks";
import { attachments, clinicalRecordImages, clinicalRecords } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { AttachmentStorage } from "@/lib/attachments/attachment-service";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { assertObjectKeyBelongsToClinic } from "@/lib/storage/clinic-object-store";
import { isReportImageMimeType, MAX_REPORT_PDF_IMAGES } from "./report-image-schemas";
import type { ReportImageMimeType } from "./report-image-schemas";

/** An image the laudo PDF embeds, in the report's order. */
export interface PdfReportImage {
  readonly imageId: string;
  readonly bytes: Uint8Array;
  readonly mimeType: ReportImageMimeType;
  readonly caption: string | null;
}

/**
 * The images chosen for the laudo of `encounterId`'s record, read through the patient's chart in
 * the issuing transaction: at most {@link MAX_REPORT_PDF_IMAGES}, in the report's order. An
 * encounter without a record, or without chosen images, gives none. The record is locked first
 * (level 3, after the issuance's encounter), so a draft's images being added, arranged or removed
 * are waited for and the PDF embeds the committed choice (review N11).
 */
export async function loadReportImagesForPdf(
  tx: TenantTx,
  chart: PatientChart,
  encounterId: string,
  storage: AttachmentStorage,
): Promise<readonly PdfReportImage[]> {
  const [record] = await tx
    .select({ id: clinicalRecords.id })
    .from(clinicalRecords)
    .where(
      and(
        eq(clinicalRecords.encounterId, encounterId),
        eq(clinicalRecords.patientId, chart.patientId),
      ),
    )
    .limit(1);
  if (record === undefined || (await lockClinicalRecord(tx, record.id)) === null) {
    return [];
  }
  const rows = await tx
    .select({
      imageId: clinicalRecordImages.id,
      caption: clinicalRecordImages.caption,
      mimeType: attachments.mimeType,
      storageKey: attachments.storageKey,
    })
    .from(clinicalRecordImages)
    .innerJoin(attachments, eq(attachments.id, clinicalRecordImages.attachmentId))
    .where(
      and(
        eq(clinicalRecordImages.clinicalRecordId, record.id),
        eq(clinicalRecordImages.patientId, chart.patientId),
        eq(clinicalRecordImages.includeInReport, true),
        isNull(clinicalRecordImages.removedAt),
      ),
    )
    .orderBy(asc(clinicalRecordImages.position))
    .limit(MAX_REPORT_PDF_IMAGES);

  const images: PdfReportImage[] = [];
  for (const row of rows) {
    const { mimeType } = row;
    if (!isReportImageMimeType(mimeType)) {
      throw new Error(`Report image ${row.imageId} has a type the PDF cannot embed`);
    }
    assertObjectKeyBelongsToClinic(tx.__tenant, row.storageKey);
    images.push({
      imageId: row.imageId,
      bytes: await storage.getObject(row.storageKey),
      mimeType,
      caption: row.caption,
    });
  }
  return images;
}
