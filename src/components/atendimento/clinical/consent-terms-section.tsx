"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CopyIcon,
  LinkIcon,
  MessageIcon,
  RotateCcwIcon,
} from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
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
  const headingId = useId();
  const listHeadingId = useId();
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
    <section aria-labelledby={headingId} className="border-t border-neutral-200 pt-4">
      <h3 id={headingId}>
        <button
          type="button"
          aria-expanded={isConsentsOpen}
          onClick={() => {
            setIsConsentsOpen((prev) => !prev);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-base font-semibold text-neutral-900 hover:text-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
        >
          <span>
            Termos de consentimento (TCLE){" "}
            <span className="font-normal text-neutral-600 tabular-nums">({consents.length})</span>
          </span>
          {isConsentsOpen ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </button>
      </h3>

      {isConsentsOpen && (
        <div className="mt-3 space-y-5">
          {consentError !== null && <InlineAlert tone="error">{consentError}</InlineAlert>}

          <div className="@container space-y-3">
            <div className="grid gap-3 @sm:grid-cols-2">
              <Field label="Modelo de termo (TCLE)">
                {(control) => (
                  <select
                    {...control}
                    value={consentTemplateKey}
                    onChange={(event) => {
                      const template = MEDICAL_TCLE_TEMPLATES.find(
                        (tpl) => tpl.key === event.target.value,
                      );
                      if (template !== undefined && template.key !== "PSICOLOGIA_CONTRATO_SIGILO") {
                        handleSelectConsentTemplate(template.key);
                      }
                    }}
                  >
                    {MEDICAL_TCLE_TEMPLATES.map((tpl) => (
                      <option key={tpl.key} value={tpl.key}>
                        {tpl.specialtyLabelPt} — {tpl.title}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Título do termo">
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    maxLength={200}
                    value={consentTitle}
                    onChange={(event) => {
                      setConsentTitle(event.target.value);
                    }}
                    placeholder="Título do termo de consentimento"
                  />
                )}
              </Field>
            </div>
            <Button
              variant="secondary"
              icon={<LinkIcon />}
              loading={isCreatingConsent}
              disabled={consentTitle.trim().length < 3}
              onClick={() => {
                void handleCreateConsent();
              }}
            >
              Gerar link para assinatura
            </Button>
          </div>

          {generatedConsentLink !== null && (
            <div className="space-y-2 rounded-lg border border-neutral-200 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-neutral-900">Link de assinatura pronto</p>
                  <p className="truncate text-xs text-neutral-600">{generatedConsentLink.title}</p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<CloseIcon />}
                  onClick={() => {
                    setGeneratedConsentLink(null);
                  }}
                >
                  <span className="sr-only">Fechar link gerado</span>
                </Button>
              </div>
              <p className="truncate rounded-md bg-neutral-100 px-2 py-1 font-mono text-xs text-neutral-900">
                {generatedConsentLink.url}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <ButtonLink size="sm" target="external" href={generatedConsentLink.url}>
                  Abrir neste aparelho
                </ButtonLink>
                <Button
                  size="sm"
                  icon={<CopyIcon />}
                  onClick={() => {
                    void handleCopyConsentLink(generatedConsentLink.url);
                  }}
                >
                  {generatedConsentLink.copied ? "Copiado" : "Copiar link"}
                </Button>
                <ButtonLink
                  size="sm"
                  target="external"
                  icon={<MessageIcon />}
                  href={whatsAppHref(
                    "",
                    consentLinkMessage(
                      clinicName,
                      generatedConsentLink.title,
                      generatedConsentLink.url,
                    ),
                  )}
                >
                  WhatsApp
                </ButtonLink>
              </div>
            </div>
          )}

          <section aria-labelledby={listHeadingId} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 id={listHeadingId} className="text-sm font-medium text-neutral-800">
                Termos do paciente ({consents.length})
              </h4>
              <Button
                size="sm"
                variant="ghost"
                icon={<RotateCcwIcon />}
                loading={isLoadingConsents}
                onClick={() => {
                  void loadConsents();
                }}
              >
                Atualizar
              </Button>
            </div>

            {isLoadingConsents && consents.length === 0 ? (
              <LoadingState label="Carregando termos..." rows={2} />
            ) : consents.length === 0 ? (
              <EmptyState title="Nenhum termo de consentimento registrado para este paciente." />
            ) : (
              <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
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
          </section>
        </div>
      )}
    </section>
  );
}
