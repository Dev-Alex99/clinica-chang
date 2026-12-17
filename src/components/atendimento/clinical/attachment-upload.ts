import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage } from "./types";

export interface AttachmentUpload {
  readonly file: File;
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly category: "EXTERNAL_EXAM" | "ULTRASOUND_IMAGE";
}

export type AttachmentUploadResult =
  | { readonly ok: true; readonly attachmentId: string | null }
  | { readonly ok: false; readonly message: string };

const uploadedAttachmentSchema = z.object({ data: z.object({ id: z.string() }) });

/**
 * Sends one file to `POST /api/v1/attachments` with the long timeout a file needs. A refusal
 * answers its pt-BR reason (`refusedMessage` when the server gives none); a request that never
 * got an answer throws, as `apiFetch` does.
 */
export async function uploadAttachment(
  upload: AttachmentUpload,
  refusedMessage: string,
): Promise<AttachmentUploadResult> {
  const formData = new FormData();
  formData.append("file", upload.file);
  formData.append("patientId", upload.patientId);
  formData.append("encounterId", upload.encounterId);
  if (upload.clinicalRecordId !== null && upload.clinicalRecordId.trim().length > 0) {
    formData.append("clinicalRecordId", upload.clinicalRecordId);
  }
  formData.append("category", upload.category);

  const response = await apiFetch("/api/v1/attachments", {
    method: "POST",
    timeout: "long",
    credentials: "same-origin",
    body: formData,
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    return { ok: false, message: extractApiErrorMessage(json, refusedMessage) };
  }
  const parsed = uploadedAttachmentSchema.safeParse(json);
  return { ok: true, attachmentId: parsed.success ? parsed.data.data.id : null };
}
