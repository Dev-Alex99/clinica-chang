"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage } from "../types";
import type { AttachmentDto } from "../types";
import { AttachmentLinkList, useEncounterAttachments } from "./encounter-attachments";
import { fetchReportImages } from "./report-images-api";

interface UltrasoundAttachmentsProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
}

/** The record's report images, as attachment ids; `"failed"` when their list did not load. */
type ReportImageIds = "loading" | "failed" | ReadonlySet<string>;

/** Read again whenever `attachments` changes, so an image added to the report since is never "earlier". */
function useReportImageAttachmentIds(
  clinicalRecordId: string | null,
  attachments: readonly AttachmentDto[],
): ReportImageIds {
  const [ids, setIds] = useState<ReportImageIds>("loading");
  useEffect(() => {
    if (clinicalRecordId === null) {
      setIds(new Set());
      return;
    }
    let active = true;
    void fetchReportImages(clinicalRecordId).then((result) => {
      if (active) {
        // An image removed from the report (review N4) is not an earlier image either.
        setIds(
          result.ok
            ? new Set([
                ...result.data.images.map((image) => image.attachmentId),
                ...result.data.removedAttachmentIds,
              ])
            : "failed",
        );
      }
    });
    return () => {
      active = false;
    };
  }, [clinicalRecordId, attachments]);
  return ids;
}

/** Images of the encounter that are not report images; when those did not load, every image, rather than hide one. */
function earlierImagesOf(
  attachments: readonly AttachmentDto[],
  reportImageIds: ReportImageIds,
): readonly AttachmentDto[] {
  if (reportImageIds === "loading") {
    return [];
  }
  return attachments.filter(
    (item) =>
      item.mimeType !== "application/pdf" &&
      (reportImageIds === "failed" || !reportImageIds.has(item.id)),
  );
}

/**
 * PDFs of the encounter's ultrasound exam (external reports, requests): upload and list. The
 * report's images have their own section; images attached to the encounter before report images
 * existed (spec 04, D8) are listed apart, read-only, so they stay reachable.
 */
export function UltrasoundAttachments({
  patientId,
  encounterId,
  clinicalRecordId,
}: UltrasoundAttachmentsProps) {
  const {
    attachments: all,
    isLoading,
    reload: loadAttachments,
  } = useEncounterAttachments(encounterId);
  const reportImageIds = useReportImageAttachmentIds(clinicalRecordId, all);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const earlierHeadingId = useId();
  const attachments = all.filter((item) => item.mimeType === "application/pdf");
  const earlierImages = earlierImagesOf(all, reportImageIds);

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
      const response = await apiFetch("/api/v1/attachments", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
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
    <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
            Documentos anexos (PDF)
          </h4>
          <p className="text-xs text-neutral-900/70">
            Laudos externos, pedidos e outros documentos em PDF (máx. 15 MB por arquivo).
          </p>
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
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-700 ${
              isUploading ? "pointer-events-none opacity-60" : ""
            }`}
          >
            {isUploading ? "Enviando..." : "+ Anexar PDF"}
          </label>
        </div>
      </div>

      {uploadError !== null && (
        <div
          role="alert"
          className="mt-2 rounded-lg border border-danger-300 bg-danger-50 px-3 py-2 text-xs text-danger-800"
        >
          {uploadError}
        </div>
      )}

      {isLoading ? (
        <p className="mt-3 text-xs text-neutral-900/80">Carregando anexos...</p>
      ) : attachments.length === 0 ? (
        <p className="mt-3 text-xs text-neutral-900/80">
          Nenhum documento anexado a este atendimento.
        </p>
      ) : (
        <AttachmentLinkList attachments={attachments} />
      )}

      {earlierImages.length > 0 && (
        <section aria-labelledby={earlierHeadingId} className="mt-4">
          <h5
            id={earlierHeadingId}
            className="text-xs font-bold uppercase tracking-wide text-primary-700"
          >
            Imagens anteriores
          </h5>
          <p className="text-xs text-neutral-900/70">
            Enviadas antes das imagens do laudo: somente consulta, não entram no PDF.
          </p>
          <AttachmentLinkList attachments={earlierImages} />
        </section>
      )}
    </div>
  );
}
