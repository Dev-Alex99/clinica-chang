"use client";

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { buildWhatsAppBrazilDigits, documentLinkMessage } from "@/lib/client/patient-messages";
import { apiFetch } from "@/lib/client/api-fetch";
import { Button } from "@/components/ui/button";
import { DocumentIcon, PrinterIcon } from "@/components/ui/icons";
import { WhatsAppIcon } from "./queue-board-icons";
import {
  CLINICAL_DOCUMENT_TYPE_LABELS,
  formatTimeBahia,
  getReleasedDocumentTitle,
  parseApiError,
  patientDetailResponseSchema,
  releasedDocumentsResponseSchema,
} from "./types";
import type { ReleasedDocumentItemDto } from "./types";

export type QueueNotice = {
  readonly tone: "success" | "warning" | "error";
  readonly text: string;
};

interface DocumentsState {
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly items: readonly ReleasedDocumentItemDto[];
}

const documentShareResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    token: z.string(),
    path: z.string(),
    expiresAt: z.string(),
  }),
});

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function loadReleasedDocuments(encounterId: string): Promise<DocumentsState> {
  try {
    const params = new URLSearchParams({ encounterId });
    const response = await apiFetch(`/api/v1/documents?${params.toString()}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    const rawBody = await readJson(response);
    if (!response.ok) {
      const message = parseApiError(
        rawBody,
        "Não foi possível consultar os documentos liberados.",
      ).message;
      return { isLoading: false, error: message, items: [] };
    }
    const parsed = releasedDocumentsResponseSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        isLoading: false,
        error: "Formato inesperado ao carregar os documentos.",
        items: [],
      };
    }
    const items = parsed.data.data.filter(
      (doc) => doc.releasedForReception && (doc.revokedAt === undefined || doc.revokedAt === null),
    );
    return { isLoading: false, error: null, items };
  } catch {
    return {
      isLoading: false,
      error: "Erro de conexão ao consultar documentos liberados.",
      items: [],
    };
  }
}

export interface QueueDocuments {
  readonly openEncounterId: string | null;
  readonly toggle: (encounterId: string) => void;
  /** The "Documentos" button and, when open, the released documents of `encounterId`. */
  readonly render: (encounterId: string, patientDisplayName: string) => ReactNode;
}

/**
 * The documents the doctor released to reception for one encounter: print the PDF or send a
 * CPF-protected link by WhatsApp (copied when the patient has no mobile number).
 */
export function useQueueDocuments(
  clinicName: string,
  notify: (notice: QueueNotice | null) => void,
): QueueDocuments {
  const [openEncounterId, setOpenEncounterId] = useState<string | null>(null);
  const [byEncounter, setByEncounter] = useState<Record<string, DocumentsState>>({});
  const [sharingDocId, setSharingDocId] = useState<string | null>(null);
  const phoneCacheRef = useRef<Record<string, string>>({});

  function toggle(encounterId: string): void {
    if (openEncounterId === encounterId) {
      setOpenEncounterId(null);
      return;
    }
    setOpenEncounterId(encounterId);
    setByEncounter((prev) => ({
      ...prev,
      [encounterId]: { isLoading: true, error: null, items: prev[encounterId]?.items ?? [] },
    }));
    void loadReleasedDocuments(encounterId).then((state) => {
      setByEncounter((prev) => ({ ...prev, [encounterId]: state }));
    });
  }

  async function patientPhone(patientId: string): Promise<string> {
    const cached = phoneCacheRef.current[patientId];
    if (cached !== undefined) {
      return cached;
    }
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (response.ok) {
        const parsed = patientDetailResponseSchema.safeParse(await readJson(response));
        if (parsed.success) {
          phoneCacheRef.current[patientId] = parsed.data.data.phone;
          return parsed.data.data.phone;
        }
      }
    } catch {
      // Without the phone the link is copied instead.
    }
    return "";
  }

  async function share(doc: ReleasedDocumentItemDto, patientDisplayName: string): Promise<void> {
    if (sharingDocId !== null) {
      return;
    }
    notify(null);
    setSharingDocId(doc.id);
    try {
      const response = await apiFetch(`/api/v1/documents/${doc.id}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });
      const rawBody = await readJson(response);
      if (!response.ok) {
        notify({
          tone: "error",
          text: parseApiError(rawBody, "Não foi possível gerar o link seguro do documento.")
            .message,
        });
        return;
      }
      const parsed = documentShareResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        notify({ tone: "error", text: "Resposta inesperada ao gerar o link de compartilhamento." });
        return;
      }

      const shareUrl = `${window.location.origin}${parsed.data.data.path}`;
      const title = getReleasedDocumentTitle(doc);
      const message = documentLinkMessage(clinicName, title, shareUrl, patientDisplayName);
      const waDigits = buildWhatsAppBrazilDigits(await patientPhone(doc.patientId));
      if (waDigits.length >= 10) {
        const waUrl = `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
        notify({
          tone: "success",
          text: `Link protegido por CPF gerado para "${title}" e aberto no WhatsApp.`,
        });
        return;
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        notify({
          tone: "success",
          text: "Link protegido por CPF copiado! Envie ao paciente e oriente a desbloquear com os 4 últimos dígitos do CPF.",
        });
      } catch {
        notify({
          tone: "warning",
          text: `Link gerado (protegido pelos 4 últimos dígitos do CPF): ${shareUrl}`,
        });
      }
    } catch {
      notify({ tone: "error", text: "Erro de conexão ao compartilhar documento." });
    } finally {
      setSharingDocId(null);
    }
  }

  function renderList(encounterId: string, patientDisplayName: string) {
    const state = byEncounter[encounterId];
    return (
      <div className="mt-2 rounded-md border border-neutral-200 bg-neutral-50 p-2.5 text-sm">
        <p className="mb-1.5 font-semibold text-neutral-900">Documentos liberados</p>
        {state === undefined || state.isLoading ? (
          <p role="status" className="py-1 text-neutral-600">
            Consultando documentos...
          </p>
        ) : state.error !== null ? (
          <p role="alert" className="py-1 text-danger-text">
            {state.error}
          </p>
        ) : state.items.length === 0 ? (
          <p className="py-1 text-neutral-600">Nenhum documento liberado.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {state.items.map((doc) => {
              const title = getReleasedDocumentTitle(doc);
              const typeLabel = CLINICAL_DOCUMENT_TYPE_LABELS[doc.documentType];
              return (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 bg-white px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-neutral-900">{title}</p>
                    <p className="text-xs tabular-nums text-neutral-600">
                      {typeLabel !== title ? `${typeLabel} · ` : ""}
                      Emitido às {formatTimeBahia(doc.issuedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<WhatsAppIcon />}
                      disabled={sharingDocId !== null}
                      loading={sharingDocId === doc.id}
                      title="Gerar link protegido por CPF e enviar por WhatsApp"
                      onClick={() => {
                        void share(doc, patientDisplayName);
                      }}
                    >
                      WhatsApp
                    </Button>
                    <a
                      href={`/api/v1/documents/${doc.id}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
                    >
                      <PrinterIcon size="sm" />
                      Imprimir PDF
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  function render(encounterId: string, patientDisplayName: string) {
    const isOpen = openEncounterId === encounterId;
    return (
      <div className="mt-3 border-t border-neutral-100 pt-2.5">
        <Button
          size="sm"
          icon={<DocumentIcon size="sm" />}
          aria-expanded={isOpen}
          onClick={() => toggle(encounterId)}
        >
          Documentos
        </Button>
        {isOpen && renderList(encounterId, patientDisplayName)}
      </div>
    );
  }

  return { openEncounterId, toggle, render };
}
