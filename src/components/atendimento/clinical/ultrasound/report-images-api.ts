import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import type { TimedFetchInit } from "@/lib/client/timed-fetch";
import { extractApiErrorMessage } from "../types";

const reportImageSchema = z.object({
  id: z.string(),
  attachmentId: z.string(),
  position: z.number().int(),
  caption: z.string().nullable(),
  includeInReport: z.boolean(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  createdAt: z.string(),
});

const reportImagesSchema = z.object({
  clinicalRecordId: z.string(),
  frozen: z.boolean(),
  maxReportImages: z.number().int(),
  images: z.array(reportImageSchema),
  removedAttachmentIds: z.array(z.string()),
});

export type ReportImage = z.infer<typeof reportImageSchema>;
export type ReportImages = z.infer<typeof reportImagesSchema>;

export type ApiResult<T> =
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly message: string };

const COMMUNICATION_ERROR = "Erro de comunicação com o servidor. Tente novamente.";

async function call<T>(
  path: string,
  init: TimedFetchInit,
  schema: z.ZodType<T>,
  fallback: string,
): Promise<ApiResult<T>> {
  try {
    const response = await apiFetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, message: extractApiErrorMessage(json, fallback) };
    }
    const envelope = z.object({ data: z.unknown() }).safeParse(json);
    const parsed = schema.safeParse(envelope.success ? envelope.data.data : undefined);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, message: fallback };
  } catch {
    return { ok: false, message: COMMUNICATION_ERROR };
  }
}

function imagesPath(clinicalRecordId: string): string {
  return `/api/v1/clinical-records/${encodeURIComponent(clinicalRecordId)}/images`;
}

export function fetchReportImages(clinicalRecordId: string): Promise<ApiResult<ReportImages>> {
  return call(
    imagesPath(clinicalRecordId),
    { method: "GET" },
    reportImagesSchema,
    "Não foi possível carregar as imagens do laudo.",
  );
}

export function uploadReportImages(
  clinicalRecordId: string,
  files: readonly File[],
): Promise<ApiResult<readonly ReportImage[]>> {
  const body = new FormData();
  for (const file of files) {
    body.append("files", file);
  }
  return call(
    imagesPath(clinicalRecordId),
    { method: "POST", body, timeout: "long" },
    z.array(reportImageSchema),
    "Não foi possível enviar as imagens.",
  );
}

/** Removes one image from the draft's report (review N4); answers the report's images. */
export function removeReportImage(
  clinicalRecordId: string,
  imageId: string,
): Promise<ApiResult<ReportImages>> {
  return call(
    `${imagesPath(clinicalRecordId)}/${encodeURIComponent(imageId)}`,
    { method: "DELETE" },
    reportImagesSchema,
    "Não foi possível remover a imagem do laudo.",
  );
}

export interface ImageArrangement {
  readonly id: string;
  readonly caption: string | null;
  readonly includeInReport: boolean;
}

export function saveReportImageArrangement(
  clinicalRecordId: string,
  images: readonly ImageArrangement[],
): Promise<ApiResult<ReportImages>> {
  return call(
    imagesPath(clinicalRecordId),
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images }),
    },
    reportImagesSchema,
    "Não foi possível salvar a organização das imagens.",
  );
}
