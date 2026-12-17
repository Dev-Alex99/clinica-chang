"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ClockIcon, ShieldCheckIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import type { ConsentSignerRole } from "@/db/schema/enums";
import { isValidCpf, stripNonDigits } from "@/lib/validators/br";
import { ConsentSignedReceipt } from "./consent-signed-receipt";
import { ConsentSignerRoleField } from "./consent-signer-role-field";
import { formatCpfInput } from "./input-masks";
import {
  NETWORK_ERROR,
  isAbortError,
  parsePublicApiError,
  readJson,
  type PublicApiError,
} from "./public-api";
import { PublicLinkStatus, problemFromApiError } from "./public-link-status";
import { PublicPageShell, TOUCH_CONTROL_TEXT } from "./public-page-shell";
import { SignaturePad } from "./signature-pad";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { timedFetch } from "@/lib/client/timed-fetch";

const publicConsentResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    clinicName: z.string(),
    title: z.string(),
    bodyText: z.string(),
    patientDisplayName: z.string(),
    professionalName: z.string(),
    councilLabel: z.string(),
    expiresAt: z.string(),
  }),
});

type PublicConsentData = z.infer<typeof publicConsentResponseSchema>["data"];

const signedConsentResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    status: z.literal("SIGNED"),
    signedAt: z.string(),
    contentHash: z.string(),
  }),
});

type SignedConsentData = z.infer<typeof signedConsentResponseSchema>["data"];

type PageState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly data: PublicConsentData }
  | {
      readonly kind: "signed";
      readonly data: PublicConsentData;
      readonly result: SignedConsentData;
      readonly signerName: string;
    }
  | { readonly kind: "error"; readonly error: PublicApiError };

function formatDateTimePtBr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function signerNameError(name: string): string | undefined {
  return name.trim().length < 2 ? "Informe o nome completo de quem está assinando." : undefined;
}

function signerCpfError(cpf: string): string | undefined {
  const digits = stripNonDigits(cpf);
  return digits.length > 0 && !isValidCpf(digits)
    ? "CPF inválido. Confira os 11 dígitos."
    : undefined;
}

export interface ConsentSignClientProps {
  readonly token: string;
  /** The clinic that issued the link; `null` when the token finds none. */
  readonly clinicName: string | null;
  /** That clinic's privacy notice, linked in the footer; `null` when the token finds none. */
  readonly privacyNoticeHref: string | null;
  readonly platformName: string;
}

export function ConsentSignClient({
  token,
  clinicName,
  privacyNoticeHref,
  platformName,
}: ConsentSignClientProps) {
  const [pageState, setPageState] = useState<PageState>({ kind: "loading" });
  const [signerName, setSignerName] = useState("");
  const [signerRole, setSignerRole] = useState<ConsentSignerRole | null>(null);
  const [signerCpf, setSignerCpf] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadConsent() {
      setPageState({ kind: "loading" });
      try {
        const response = await timedFetch(`/api/public/termo/${encodeURIComponent(token)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJson(response);

        if (!response.ok) {
          setPageState({
            kind: "error",
            error: parsePublicApiError(
              response.status,
              payload,
              "Não foi possível carregar o termo de consentimento.",
            ),
          });
          return;
        }

        const parsed = publicConsentResponseSchema.safeParse(payload);
        if (!parsed.success) {
          setPageState({
            kind: "error",
            error: parsePublicApiError(
              500,
              null,
              "Recebemos uma resposta inesperada do servidor. Tente recarregar a página.",
            ),
          });
          return;
        }

        setSignerName(parsed.data.data.patientDisplayName);
        setPageState({ kind: "ready", data: parsed.data.data });
      } catch (error: unknown) {
        if (isAbortError(error)) return;
        setPageState({ kind: "error", error: NETWORK_ERROR });
      }
    }

    void loadConsent();

    return () => {
      controller.abort();
    };
  }, [token]);

  const focusField = (name: string): void => {
    const element = formRef.current?.elements.namedItem(name);
    if (element instanceof HTMLElement) element.focus();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pageState.kind !== "ready" || isSubmitting) return;

    // The fields show their own errors once the form is submitted.
    if (signerNameError(signerName) !== undefined) {
      focusField("signerName");
      return;
    }
    if (signerCpfError(signerCpf) !== undefined) {
      focusField("signerCpf");
      return;
    }
    if (signerRole === null) {
      setSubmitError("Informe quem está assinando o termo.");
      return;
    }
    if (!hasDrawn) {
      setSubmitError("Desenhe sua assinatura na área indicada antes de confirmar.");
      return;
    }
    if (!accepted) {
      setSubmitError("Marque a confirmação de leitura e aceite do termo para prosseguir.");
      return;
    }

    const canvas = canvasRef.current;
    if (canvas === null) {
      setSubmitError(
        "Não foi possível capturar a assinatura. Recarregue a página e tente novamente.",
      );
      return;
    }

    const trimmedName = signerName.trim();
    const trimmedCpf = signerCpf.trim();
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await timedFetch(`/api/public/termo/${encodeURIComponent(token)}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerName: trimmedName,
          signerRole,
          signerCpf: trimmedCpf.length > 0 ? trimmedCpf : null,
          signatureDataUrl: canvas.toDataURL("image/png"),
          accepted: true,
        }),
      });
      const payload = await readJson(response);

      if (!response.ok) {
        const error = parsePublicApiError(
          response.status,
          payload,
          "Não foi possível registrar sua assinatura. Tente novamente.",
        );
        if (response.status === 404 || response.status === 410) {
          setPageState({ kind: "error", error });
          return;
        }
        setSubmitError(error.details[0]?.message ?? error.message);
        return;
      }

      const signed = signedConsentResponseSchema.safeParse(payload);
      if (!signed.success) {
        setSubmitError(
          "A assinatura foi enviada, mas recebemos uma resposta inesperada. Confirme com a recepção.",
        );
        return;
      }

      setPageState({
        kind: "signed",
        data: pageState.data,
        result: signed.data.data,
        signerName: trimmedName,
      });
    } catch {
      setSubmitError(
        "Falha de conexão ao enviar sua assinatura. Verifique sua internet e tente novamente.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const headerClinic =
    pageState.kind === "ready" || pageState.kind === "signed"
      ? pageState.data.clinicName
      : clinicName;

  return (
    <PublicPageShell
      clinicName={headerClinic}
      platformName={platformName}
      privacyNoticeHref={privacyNoticeHref}
      width="lg"
    >
      {pageState.kind === "loading" ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <LoadingState label="Carregando termo de consentimento" rows={6} />
        </div>
      ) : null}

      {pageState.kind === "error" ? (
        <PublicLinkStatus
          subject="termo"
          problem={problemFromApiError(pageState.error.status, pageState.error.code)}
          message={pageState.error.message}
          onRetry={() => window.location.reload()}
        />
      ) : null}

      {pageState.kind === "signed" ? (
        <ConsentSignedReceipt
          clinicName={pageState.data.clinicName}
          title={pageState.data.title}
          patientDisplayName={pageState.data.patientDisplayName}
          signerName={pageState.signerName}
          signedAt={pageState.result.signedAt}
          contentHash={pageState.result.contentHash}
        />
      ) : null}

      {pageState.kind === "ready" ? (
        <article className="rounded-lg border border-neutral-200 bg-white">
          <div className="flex flex-col gap-2 px-5 pt-6 pb-5 sm:px-8 sm:pt-8">
            <h1 className="text-2xl font-semibold text-neutral-900">{pageState.data.title}</h1>
            <p className="flex items-center gap-1.5 text-sm text-neutral-600 tabular-nums">
              <ClockIcon size="sm" />
              Válido até {formatDateTimePtBr(pageState.data.expiresAt)}
            </p>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-y border-neutral-200 bg-neutral-50 px-5 py-4 sm:grid-cols-2 sm:px-8">
            <div>
              <dt className="text-sm text-neutral-600">Paciente</dt>
              <dd className="mt-0.5 text-sm font-semibold text-neutral-900">
                {pageState.data.patientDisplayName}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-neutral-600">Profissional responsável</dt>
              <dd className="mt-0.5 text-sm font-semibold text-neutral-900">
                {pageState.data.professionalName}
              </dd>
              <dd className="text-sm text-neutral-700">{pageState.data.councilLabel}</dd>
            </div>
          </dl>

          <div className="flex flex-col gap-8 px-5 py-6 sm:px-8">
            <section aria-labelledby="consent-body-title" className="flex flex-col gap-2">
              <h2 id="consent-body-title" className="text-base font-semibold text-neutral-900">
                Leia o termo completo
              </h2>
              <div
                role="region"
                tabIndex={0}
                aria-label="Texto completo do Termo de Consentimento"
                className="max-h-[380px] overflow-y-auto rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-base whitespace-pre-wrap text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 sm:max-h-[420px] sm:p-5"
              >
                {pageState.data.bodyText}
              </div>
            </section>

            <form
              method="post"
              ref={formRef}
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col gap-6 border-t border-neutral-200 pt-6"
            >
              <DisabledUntilHydrated>
                <ConsentSignerRoleField
                  value={signerRole}
                  disabled={isSubmitting}
                  onChange={(role) => {
                    setSignerRole(role);
                    if (
                      role === "LEGAL_GUARDIAN" &&
                      signerName === pageState.data.patientDisplayName
                    ) {
                      setSignerName("");
                    }
                    if (submitError !== null) setSubmitError(null);
                  }}
                />

                <Field
                  label="Nome completo do assinante"
                  hint="Se o responsável legal estiver assinando, informe o nome dele."
                  error={signerNameError(signerName)}
                >
                  {(control) => (
                    <input
                      {...control}
                      className={`${control.className} ${TOUCH_CONTROL_TEXT}`}
                      name="signerName"
                      type="text"
                      required
                      autoComplete="name"
                      enterKeyHint="next"
                      maxLength={160}
                      value={signerName}
                      disabled={isSubmitting}
                      onChange={(event) => {
                        setSignerName(event.target.value);
                        if (submitError !== null) setSubmitError(null);
                      }}
                    />
                  )}
                </Field>

                <Field
                  label="CPF de quem está assinando"
                  hint="Obrigatório quando o CPF de quem assina consta no cadastro da clínica."
                  error={signerCpfError(signerCpf)}
                >
                  {(control) => (
                    <input
                      {...control}
                      className={`${control.className} ${TOUCH_CONTROL_TEXT} tabular-nums sm:max-w-xs`}
                      name="signerCpf"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      enterKeyHint="done"
                      maxLength={14}
                      placeholder="000.000.000-00"
                      value={signerCpf}
                      disabled={isSubmitting}
                      onChange={(event) => {
                        setSignerCpf(formatCpfInput(event.target.value));
                        if (submitError !== null) setSubmitError(null);
                      }}
                    />
                  )}
                </Field>

                <SignaturePad
                  canvasRef={canvasRef}
                  hasDrawn={hasDrawn}
                  disabled={isSubmitting}
                  onDrawnChange={(drawn) => {
                    setHasDrawn(drawn);
                    setSubmitError(null);
                  }}
                />

                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3.5 has-[:checked]:border-primary-600 has-[:checked]:bg-primary-50">
                  <input
                    name="accepted"
                    type="checkbox"
                    checked={accepted}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setAccepted(event.target.checked);
                      if (submitError !== null) setSubmitError(null);
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                  />
                  <span className="text-sm font-medium text-neutral-900">
                    Li e concordo integralmente com o Termo de Consentimento acima
                  </span>
                </label>

                {submitError !== null ? (
                  <InlineAlert tone="error">{submitError}</InlineAlert>
                ) : null}

                <div className="grid gap-3">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={isSubmitting}
                    disabled={signerRole === null || !hasDrawn || !accepted}
                  >
                    Assinar termo
                  </Button>
                  <p className="flex items-center justify-center gap-1.5 text-center text-xs text-neutral-600">
                    <span className="text-primary-700">
                      <ShieldCheckIcon size="sm" />
                    </span>
                    Arquivado diretamente no seu prontuário na {pageState.data.clinicName}.
                  </p>
                </div>
              </DisabledUntilHydrated>
            </form>
          </div>
        </article>
      ) : null}
    </PublicPageShell>
  );
}
