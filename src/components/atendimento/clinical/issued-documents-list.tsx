"use client";

import { useState } from "react";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LinkIcon } from "@/components/ui/icons";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import { documentLinkMessage, whatsAppHref } from "@/lib/client/patient-messages";
import { documentShareLinkResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalDocumentDto } from "./api-schemas";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";

interface DocumentShareLinkState {
  readonly url: string;
  readonly expiresAt: string;
  readonly copied: boolean;
}

const DOC_TYPE_LABELS: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "Receituário",
  MEDICAL_CERTIFICATE: "Atestado",
  REFERRAL: "Encaminhamento",
  EXAM_REQUEST: "Exames",
  ULTRASOUND_REPORT: "Laudo USG",
  PSYCHOLOGY_DECLARATION: "Declaração psicológica",
  ANAPHYLAXIS_ACTION_PLAN: "Plano de anafilaxia",
};

const PILL_CLASS = "inline-flex rounded-full border px-2 py-0.5 text-xs font-medium";

/** Opens the PDF in a new tab: a link, styled as the row's one primary action. */
const PDF_LINK_CLASS =
  "inline-flex h-8 items-center rounded-md bg-primary-600 px-3 text-sm font-medium text-white hover:bg-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11";

interface IssuedDocumentsListProps {
  readonly documents: readonly ClinicalDocumentDto[];
  readonly isLoading: boolean;
  /** The panel's error line: `null` clears it. */
  readonly onError: (message: string | null) => void;
  /** The panel's confirmation line: `null` clears it. */
  readonly onSuccess: (message: string | null) => void;
  /** A document was revoked: the panel reloads its list (and the last prescription). */
  readonly onRevoked: (document: ClinicalDocumentDto) => Promise<void>;
}

/**
 * The documents issued in this encounter: open the PDF, share a CPF-protected link, or revoke
 * (behind "Mais ações" and a reason, so red appears only in the confirmation; spec 05, D4).
 */
export function IssuedDocumentsList({
  documents,
  isLoading,
  onError,
  onSuccess,
  onRevoked,
}: IssuedDocumentsListProps) {
  const clinicName = useActiveClinicName();
  const [sharingDocId, setSharingDocId] = useState<string | null>(null);
  const [shareLinksByDocId, setShareLinksByDocId] = useState<
    Readonly<Record<string, DocumentShareLinkState>>
  >({});
  const [revokingDocId, setRevokingDocId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [isRevokingDoc, setIsRevokingDoc] = useState(false);

  async function copyShareUrl(docId: string, url: string): Promise<void> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(url);
        setShareLinksByDocId((prev) => {
          const current = prev[docId];
          if (current === undefined) {
            return prev;
          }
          return {
            ...prev,
            [docId]: { ...current, copied: true },
          };
        });
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  async function handleShareDocument(doc: ClinicalDocumentDto): Promise<void> {
    setSharingDocId(doc.id);
    onError(null);
    try {
      const response = await apiFetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/share`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onError(
          extractApiErrorMessage(json, "Não foi possível gerar o link protegido do documento."),
        );
        return;
      }
      const parsed = documentShareLinkResponseSchema.safeParse(json);
      if (!parsed.success) {
        onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const fullUrl = `${origin}${parsed.data.data.path}`;
      const { expiresAt } = parsed.data.data;

      let copied = false;
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
          await navigator.clipboard.writeText(fullUrl);
          copied = true;
        }
      } catch {
        copied = false;
      }

      setShareLinksByDocId((prev) => ({
        ...prev,
        [doc.id]: { url: fullUrl, expiresAt, copied },
      }));
      onSuccess(
        copied
          ? "Link protegido por CPF gerado e copiado para a área de transferência."
          : "Link protegido por CPF gerado com sucesso.",
      );
    } catch {
      onError("Erro de comunicação ao gerar o link de compartilhamento.");
    } finally {
      setSharingDocId(null);
    }
  }

  async function handleRevokeDocument(doc: ClinicalDocumentDto): Promise<void> {
    const trimmedReason = revokeReason.trim();
    if (trimmedReason.length < 3) {
      onError("Informe o motivo da anulação (mínimo de 3 caracteres).");
      return;
    }

    setIsRevokingDoc(true);
    onError(null);
    onSuccess(null);
    try {
      const response = await apiFetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/revoke`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmedReason }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onError(extractApiErrorMessage(json, "Não foi possível anular o documento."));
        return;
      }

      setRevokingDocId(null);
      setRevokeReason("");
      setShareLinksByDocId((prev) => {
        if (prev[doc.id] === undefined) {
          return prev;
        }
        const next = { ...prev };
        delete next[doc.id];
        return next;
      });
      onSuccess("Documento anulado com sucesso.");
      await onRevoked(doc);
    } catch {
      onError("Erro de comunicação ao anular o documento clínico.");
    } finally {
      setIsRevokingDoc(false);
    }
  }

  function closeRevoke(): void {
    setRevokingDocId(null);
    setRevokeReason("");
  }

  return (
    <section aria-labelledby="issued-documents-title" className="border-t border-neutral-100 pt-4">
      <h3 id="issued-documents-title" className="mb-2.5 text-sm font-semibold text-neutral-900">
        Emitidos neste atendimento ({documents.length})
      </h3>

      {isLoading ? (
        <LoadingState label="Carregando documentos..." rows={2} />
      ) : documents.length === 0 ? (
        <EmptyState title="Nenhum documento emitido até o momento." />
      ) : (
        <ul className="space-y-2">
          {documents.map((doc) => {
            const isRevoked = doc.revokedAt !== null;
            const isRevokeOpen = revokingDocId === doc.id;
            const shareState = shareLinksByDocId[doc.id];
            const docTitle = doc.payload.title ?? DOC_TYPE_LABELS[doc.documentType];
            const whatsappHref =
              isRevoked || shareState === undefined
                ? null
                : whatsAppHref("", documentLinkMessage(clinicName, docTitle, shareState.url, null));
            const revokeInputId = `revoke-reason-${doc.id}`;

            return (
              <li
                key={doc.id}
                className="rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 text-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`${PILL_CLASS} ${
                          isRevoked
                            ? "border-neutral-300 bg-neutral-100 text-neutral-600"
                            : "border-primary-200 bg-primary-50 text-primary-800"
                        }`}
                      >
                        {DOC_TYPE_LABELS[doc.documentType]}
                      </span>
                      {isRevoked && (
                        <span
                          title={doc.revocationReason ?? "Documento anulado"}
                          className={`${PILL_CLASS} border-neutral-300 bg-neutral-200/80 text-neutral-700`}
                        >
                          Anulado
                        </span>
                      )}
                      <span className="text-xs tabular-nums text-neutral-600">
                        {formatDateTimeBahia(doc.issuedAt)}
                      </span>
                    </div>
                    <p
                      className={
                        isRevoked
                          ? "mt-1 truncate font-medium text-neutral-600 line-through"
                          : "mt-1 truncate font-semibold text-neutral-900"
                      }
                    >
                      {docTitle}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-neutral-600">
                      {doc.verificationCode} •{" "}
                      {doc.releasedForReception ? "Recepção" : "Consultório"}
                    </p>
                    {isRevoked &&
                      doc.revocationReason !== null &&
                      doc.revocationReason !== undefined &&
                      doc.revocationReason.trim().length > 0 && (
                        <p title={doc.revocationReason} className="mt-1 text-xs text-neutral-600">
                          Motivo da anulação: {doc.revocationReason}
                        </p>
                      )}
                  </div>

                  {!isRevoked && (
                    <div className="flex shrink-0 items-center gap-1">
                      <a
                        href={`/api/v1/documents/${doc.id}/pdf`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={PDF_LINK_CLASS}
                      >
                        Abrir PDF
                      </a>
                      <ActionMenu
                        label={`Mais ações para ${docTitle}`}
                        items={[
                          {
                            label: sharingDocId === doc.id ? "Gerando link..." : "Compartilhar",
                            icon: <LinkIcon />,
                            disabled: sharingDocId === doc.id,
                            onSelect: () => {
                              void handleShareDocument(doc);
                            },
                          },
                          {
                            label: "Anular",
                            danger: true,
                            onSelect: () => {
                              setRevokingDocId(doc.id);
                              setRevokeReason("");
                              onError(null);
                            },
                          },
                        ]}
                      />
                    </div>
                  )}
                </div>

                {!isRevoked && isRevokeOpen && (
                  <div className="mt-2 space-y-2 rounded-md border border-danger-200 bg-danger-50/60 p-2.5">
                    <label
                      htmlFor={revokeInputId}
                      className="block text-sm font-medium text-danger-900"
                    >
                      Motivo da anulação
                    </label>
                    <input
                      id={revokeInputId}
                      type="text"
                      minLength={3}
                      maxLength={500}
                      // The doctor just chose "Anular": the reason is the next thing to type.
                      autoFocus
                      value={revokeReason}
                      onChange={(event) => {
                        setRevokeReason(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === "Enter" && revokeReason.trim().length >= 3) {
                          event.preventDefault();
                          void handleRevokeDocument(doc);
                        }
                        if (event.key === "Escape") {
                          closeRevoke();
                        }
                      }}
                      placeholder="Informe o motivo (mín. 3 caracteres)"
                      className="w-full rounded-md border border-danger-200 bg-white px-3 py-2 text-sm text-neutral-900 focus-visible:outline-2 focus-visible:outline-accent-600"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isRevokingDoc}
                        onClick={closeRevoke}
                      >
                        Cancelar
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={isRevokingDoc}
                        disabled={revokeReason.trim().length < 3}
                        onClick={() => {
                          void handleRevokeDocument(doc);
                        }}
                      >
                        {isRevokingDoc ? "Anulando..." : "Confirmar anulação"}
                      </Button>
                    </div>
                  </div>
                )}

                {!isRevoked && shareState !== undefined && whatsappHref !== null && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary-200 bg-white px-2.5 py-2">
                    <span className="text-xs font-medium text-neutral-800">
                      Link protegido por CPF pronto
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void copyShareUrl(doc.id, shareState.url);
                        }}
                      >
                        {shareState.copied ? "Copiado!" : "Copiar link"}
                      </Button>
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
                      >
                        WhatsApp
                      </a>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
