import { z } from "zod";

/**
 * Limits of a report's images (spec 04, D8). The browser compresses each image to a JPEG before
 * upload; the server holds every image to {@link REPORT_IMAGE_MAX_BYTES} and the PDF to
 * {@link MAX_REPORT_PDF_IMAGES} images, so an issued laudo stays a few megabytes at most.
 */
export const REPORT_IMAGE_MIME_TYPES = ["image/jpeg", "image/png"] as const;
export type ReportImageMimeType = (typeof REPORT_IMAGE_MIME_TYPES)[number];

/** 1 MiB: a compressed ultrasound frame is a few hundred kilobytes. */
export const REPORT_IMAGE_MAX_BYTES = 1024 * 1024;
/** Images in one upload: twelve compressed images stay under the 16 MB request limit. */
export const MAX_REPORT_IMAGES_PER_UPLOAD = 12;
/** Images a record may hold. */
export const MAX_REPORT_IMAGES_PER_RECORD = 40;
/** Images the laudo PDF may embed. */
export const MAX_REPORT_PDF_IMAGES = 8;
export const REPORT_IMAGE_CAPTION_MAX_LENGTH = 300;

export function isReportImageMimeType(value: string): value is ReportImageMimeType {
  return (REPORT_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

export const clinicalRecordIdParamSchema = z.string().uuid("ID de prontuário inválido.");

/**
 * The whole arrangement of a record's images, in the new order: every image of the record exactly
 * once, with its caption and whether the PDF embeds it.
 */
export const arrangeReportImagesSchema = z.object({
  images: z
    .array(
      z.object({
        id: z.string().uuid("ID de imagem inválido."),
        caption: z
          .string()
          .trim()
          .max(
            REPORT_IMAGE_CAPTION_MAX_LENGTH,
            `A legenda deve ter no máximo ${String(REPORT_IMAGE_CAPTION_MAX_LENGTH)} caracteres.`,
          )
          .nullable()
          .transform((value) => (value === null || value.length === 0 ? null : value)),
        includeInReport: z.boolean(),
      }),
    )
    .max(MAX_REPORT_IMAGES_PER_RECORD)
    .refine((images) => new Set(images.map((image) => image.id)).size === images.length, {
      message: "Cada imagem deve aparecer uma única vez.",
    })
    .refine(
      (images) => images.filter((image) => image.includeInReport).length <= MAX_REPORT_PDF_IMAGES,
      {
        message: `Escolha no máximo ${String(MAX_REPORT_PDF_IMAGES)} imagens para o PDF do laudo.`,
      },
    ),
});

export type ArrangeReportImagesInput = z.input<typeof arrangeReportImagesSchema>;

/** One image of the report as the API returns it. */
export interface ReportImageDto {
  readonly id: string;
  readonly attachmentId: string;
  readonly position: number;
  readonly caption: string | null;
  readonly includeInReport: boolean;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export interface ReportImagesDto {
  readonly clinicalRecordId: string;
  /** The record is signed: its images can no longer change. */
  readonly frozen: boolean;
  readonly maxReportImages: number;
  readonly images: readonly ReportImageDto[];
  /**
   * Files of images removed from the draft (review N4). Attachments are never deleted, so the
   * encounter still lists them; the screen leaves them out of its earlier images.
   */
  readonly removedAttachmentIds: readonly string[];
}

export const reportImageIdParamSchema = z.string().uuid("ID de imagem inválido.");

/** A file of an upload, as the route read it from the multipart body. */
export interface ReportImageUpload {
  readonly fileName: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
}
