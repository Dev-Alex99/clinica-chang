"use client";

import { useCallback, useEffect, useState } from "react";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { apiFetch } from "@/lib/client/api-fetch";
import { consentLinkMessage, whatsAppHref } from "@/lib/client/patient-messages";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { getTcleTemplate, TCLE_TEMPLATES } from "@/lib/consents/tcle-templates";
import type { ConsentTemplateKey } from "@/lib/consents/tcle-templates";
import {
  consentTermListResponseSchema,
  createdConsentTermResponseSchema,
  UNEXPECTED_RESPONSE_MESSAGE,
} from "./api-schemas";
import type { ConsentTermDto } from "./api-schemas";
import { ConsentTermListItem } from "./consent-term-list-item";
import { extractApiErrorMessage } from "./types";

type MedicalConsentTemplateKey = Exclude<ConsentTemplateKey, "PSICOLOGIA_CONTRATO_SIGILO">;

const MEDICAL_TCLE_TEMPLATES = TCLE_TEMPLATES.filter((tpl) => tpl.domain === "MEDICAL");

function resolveDefaultConsentTemplateKey(
  specialty: SpecialtyPayload["specialty"],
): MedicalConsentTemplateKey {
  switch (specialty) {
    case "ALERGOLOGIA":
      return "ALERGOLOGIA_PRICK_TEST";
    case "ULTRASSONOGRAFIA":
      return "ULTRASSONOGRAFIA_EXAME";
    case "CLINICA_GERAL":
    case "GINECOLOGIA_OBSTETRICIA":
    case "PEDIATRIA":
      return "CLINICA_GERAL_PROCEDIMENTO";
  }
}

interface GeneratedConsentLinkState {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly expiresAt: string;
  readonly copied: boolean;
}

interface ConsentTermsSectionProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly specialty: SpecialtyPayload["specialty"];
}

/**
 * Collapsible TCLE section of the documents panel: issues signing links from the medical
 * templates, lists the patient's terms and reissues a link for a term blocked by failed
 * identity checks.
 */
export function ConsentTermsSection({
  patientId,
  encounterId,
  specialty,
}: ConsentTermsSectionProps) {
  const clinicName = useActiveClinicName();
  const initialConsentKey = resolveDefaultConsentTemplateKey(specialty);
  const [isConsentsOpen, setIsConsentsOpen] = useState(false);
  const [consents, setConsents] = useState<readonly ConsentTermDto[]>([]);
  const [isLoadingConsents, setIsLoadingConsents] = useState(false);
  const [consentTemplateKey, setConsentTemplateKey] =
    useState<MedicalConsentTemplateKey>(initialConsentKey);
  const [consentTitle, setConsentTitle] = useState<string>(
    () => getTcleTemplate(initialConsentKey).title,
  );
  const [isCreatingConsent, setIsCreatingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [generatedConsentLink, setGeneratedConsentLink] =
    useState<GeneratedConsentLinkState | null>(null);
  const [reissuingConsentId, setReissuingConsentId] = useState<string | null>(null);

  const loadConsents = useCallback(async (): Promise<void> => {
    setIsLoadingConsents(true);
    try {
      const response = await apiFetch(
        `/api/v1/consents?patientId=${encodeURIComponent(patientId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      const parsed = consentTermListResponseSchema.safeParse(json);
      if (!parsed.success) {
        setConsentError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setConsents(parsed.data.data);
    } catch {
      // Non-blocking consent list load
    } finally {
      setIsLoadingConsents(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadConsents();
  }, [loadConsents]);

  function handleSelectConsentTemplate(nextKey: MedicalConsentTemplateKey): void {
    setConsentTemplateKey(nextKey);
    setConsentTitle(getTcleTemplate(nextKey).title);
    setConsentError(null);
  }

  async function handleCreateConsent(): Promise<void> {
    const trimmedTitle = consentTitle.trim();
    if (trimmedTitle.length < 3) {
      setConsentError("Informe um título com ao menos 3 caracteres para o termo.");
      return;
    }

    const template = getTcleTemplate(consentTemplateKey);
    setIsCreatingConsent(true);
    try {
      await requestSigningLink(
        "/api/v1/consents",
        {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patientId,
            encounterId,
            templateKey: template.key,
            title: trimmedTitle,
            bodyText: template.bodyText,
          }),
        },
        "Não foi possível gerar o link do termo de consentimento.",
      );
    } finally {
      setIsCreatingConsent(false);
    }
  }

  async function handleReissueConsent(consentId: string): Promise<void> {
    setReissuingConsentId(consentId);
    try {
      await requestSigningLink(
        `/api/v1/consents/${encodeURIComponent(consentId)}/reissue`,
        {},
        "Não foi possível gerar um novo link do termo de consentimento.",
      );
    } finally {
      setReissuingConsentId(null);
    }
  }

  /** POSTs a request that issues a signing link, then shows that link and reloads the list. */
  async function requestSigningLink(
    url: string,
    init: Pick<RequestInit, "headers" | "body">,
    failureMessage: string,
  ): Promise<void> {
    setConsentError(null);
    try {
      const response = await apiFetch(url, { ...init, method: "POST", credentials: "same-origin" });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setConsentError(extractApiErrorMessage(json, failureMessage));
        return;
      }

      const parsed = createdConsentTermResponseSchema.safeParse(json);
      if (!parsed.success) {
        setConsentError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      const { consent, path } = parsed.data.data;
      const origin = typeof window !== "undefined" ? window.location.origin : "";

      setGeneratedConsentLink({
        id: consent.id,
        title: consent.title,
        url: `${origin}${path}`,
        expiresAt: consent.expiresAt,
        copied: false,
      });
      setIsConsentsOpen(true);
      await loadConsents();
    } catch {
      setConsentError("Erro de comunicação ao gerar o link de assinatura do termo.");
    }
  }

  async function handleCopyConsentLink(url: string): Promise<void> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(url);
        setGeneratedConsentLink((prev) => (prev !== null ? { ...prev, copied: true } : null));
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <section className="border-t border-neutral-100 pt-4">
      <button
        type="button"
        aria-expanded={isConsentsOpen}
        onClick={() => {
          setIsConsentsOpen((prev) => !prev);
        }}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-left transition-colors hover:bg-primary-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
      >
        <span className="flex items-center gap-2">
          <span className="text-xs font-bold text-neutral-900">Termos de Consentimento (TCLE)</span>
          <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-primary-300 bg-white px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary-700">
            {consents.length}
          </span>
        </span>
        <svg
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-primary-700 transition-transform duration-150 ${
            isConsentsOpen ? "rotate-180" : ""
          }`}
        >
          <path
            d="M5.5 7.75L10 12.25L14.5 7.75"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {isConsentsOpen && (
        <div className="mt-2.5 space-y-3">
          {consentError !== null && (
            <div
              role="alert"
              className="rounded-lg border border-danger-300 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-900"
            >
              {consentError}
            </div>
          )}

          {/* Quick TCLE Creator */}
          <div className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50/80 p-3">
            <div>
              <label
                htmlFor="tcle-template"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Modelo de Termo (TCLE)
              </label>
              <select
                id="tcle-template"
                value={consentTemplateKey}
                onChange={(event) => {
                  const template = MEDICAL_TCLE_TEMPLATES.find(
                    (tpl) => tpl.key === event.target.value,
                  );
                  if (template !== undefined && template.key !== "PSICOLOGIA_CONTRATO_SIGILO") {
                    handleSelectConsentTemplate(template.key);
                  }
                }}
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              >
                {MEDICAL_TCLE_TEMPLATES.map((tpl) => (
                  <option key={tpl.key} value={tpl.key}>
                    {tpl.specialtyLabelPt} — {tpl.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="tcle-title"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Título do Termo
              </label>
              <input
                id="tcle-title"
                type="text"
                maxLength={200}
                value={consentTitle}
                onChange={(event) => {
                  setConsentTitle(event.target.value);
                }}
                placeholder="Título do termo de consentimento"
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <button
              type="button"
              disabled={isCreatingConsent || consentTitle.trim().length < 3}
              onClick={() => {
                void handleCreateConsent();
              }}
              className="w-full rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isCreatingConsent ? "Gerando link..." : "Gerar Link p/ Assinatura"}
            </button>
          </div>

          {/* Generated Signing Link Banner */}
          {generatedConsentLink !== null && (
            <div className="space-y-2 rounded-xl border border-primary-300 bg-primary-50/65 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-neutral-900">
                    Link de assinatura pronto
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-neutral-900/80">
                    {generatedConsentLink.title}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Fechar link gerado"
                  onClick={() => {
                    setGeneratedConsentLink(null);
                  }}
                  className="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold text-neutral-900/70 hover:bg-white hover:text-neutral-900"
                >
                  ×
                </button>
              </div>

              <p className="truncate rounded-md border border-neutral-200 bg-white px-2 py-1 font-mono text-[10px] text-neutral-900">
                {generatedConsentLink.url}
              </p>

              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={generatedConsentLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-md bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-primary-700"
                >
                  Abrir neste aparelho
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyConsentLink(generatedConsentLink.url);
                  }}
                  className="rounded-md border border-primary-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900"
                >
                  {generatedConsentLink.copied ? "Copiado!" : "Copiar Link"}
                </button>
                <a
                  href={whatsAppHref(
                    "",
                    consentLinkMessage(
                      clinicName,
                      generatedConsentLink.title,
                      generatedConsentLink.url,
                    ),
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-md bg-success-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-success-800"
                >
                  WhatsApp
                </a>
              </div>
            </div>
          )}

          {/* Existing Patient Consents List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-primary-700">
                Termos do Paciente ({consents.length})
              </span>
              <button
                type="button"
                disabled={isLoadingConsents}
                onClick={() => {
                  void loadConsents();
                }}
                className="rounded-md border border-primary-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900 disabled:opacity-55"
              >
                {isLoadingConsents ? "Atualizando..." : "Atualizar"}
              </button>
            </div>

            {isLoadingConsents && consents.length === 0 ? (
              <p className="text-xs text-neutral-900/70">Carregando termos...</p>
            ) : consents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 bg-neutral-50 p-3 text-center text-xs text-neutral-900/75">
                Nenhum termo de consentimento registrado para este paciente.
              </div>
            ) : (
              <ul className="space-y-1.5">
                {consents.map((consent) => (
                  <ConsentTermListItem
                    key={consent.id}
                    consent={consent}
                    onReissue={(consentId) => {
                      void handleReissueConsent(consentId);
                    }}
                    isReissuing={reissuingConsentId === consent.id}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
