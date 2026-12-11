"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { attachmentListResponseSchema } from "../api-schemas";
import { extractApiErrorMessage, formatDateTimeBahia, formatFileSize } from "../types";
import type { AttachmentDto } from "../types";

interface UltrasoundAttachmentsProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
}

/** PDFs of the encounter's ultrasound exam (external reports, requests): upload and list. The report's images have their own section. */
export function UltrasoundAttachments({ patientId, encounterId, clinicalRecordId }: UltrasoundAttachmentsProps) {
  const [attachments, setAttachments] = useState<readonly AttachmentDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();

  const loadAttachments = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await apiFetch(`/api/v1/attachments?encounterId=${encodeURIComponent(encounterId)}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        return;
      }
      const parsed = attachmentListResponseSchema.safeParse(await response.json().catch(() => null));
      if (parsed.success) {
        setAttachments(parsed.data.data.filter((item) => item.mimeType === "application/pdf"));
      }
    } catch {
      // The list is a convenience: a failed load leaves the report usable.
    } finally {
      setIsLoading(false);
    }
  }, [encounterId]);

  useEffect(() => {
    void loadAttachments();
  }, [loadAttachments]);

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    setIsUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("patientId", patientId);
      formData.append("encounterId", encounterId);
      if (clinicalRecordId !== null) {
        formData.append("clinicalRecordId", clinicalRecordId);
      }
      formData.append("category", "ULTRASOUND_IMAGE");
      const response = await apiFetch("/api/v1/attachments", { method: "POST", credentials: "same-origin", body: formData });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setUploadError(extractApiErrorMessage(json, "Não foi possível enviar o anexo."));
        return;
      }
      await loadAttachments();
    } catch {
      setUploadError("Erro de comunicação ao enviar o anexo.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
    }
  }

  return (
    <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">Documentos anexos (PDF)</h4>
          <p className="text-xs text-[#263547]/70">Laudos externos, pedidos e outros documentos em PDF (máx. 15 MB por arquivo).</p>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf"
            disabled={isUploading}
            onChange={(event) => {
              void handleFileUpload(event);
            }}
            className="sr-only"
            id={inputId}
          />
          <label
            htmlFor={inputId}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] ${
              isUploading ? "pointer-events-none opacity-60" : ""
            }`}
          >
            {isUploading ? "Enviando..." : "+ Anexar PDF"}
          </label>
        </div>
      </div>

      {uploadError !== null && (
        <div role="alert" className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {uploadError}
        </div>
      )}

      {isLoading ? (
        <p className="mt-3 text-xs text-[#263547]/60">Carregando anexos...</p>
      ) : attachments.length === 0 ? (
        <p className="mt-3 text-xs text-[#263547]/60">Nenhum documento anexado a este atendimento.</p>
      ) : (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {attachments.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#C3E7EC] bg-white px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-[#263547]">{item.fileName}</p>
                <p className="text-[11px] text-slate-500">
                  {formatFileSize(item.sizeBytes)} • {formatDateTimeBahia(item.createdAt)}
                </p>
              </div>
              <a
                href={`/api/v1/attachments/${item.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1.5 text-xs font-semibold text-[#1E7A84] hover:bg-[#9ED8DF]/50 hover:text-[#263547]"
              >
                Visualizar
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
