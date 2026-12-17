"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { CheckCircleIcon, ClockIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { stripNonDigits } from "@/lib/validators/br";
import {
  OnboardingCheckbox,
  type OnboardingBinding,
  type UpdateOnboardingValue,
} from "./onboarding-controls";
import {
  AddressFields,
  AdditionalFields,
  ContactFields,
  GuardianFields,
  PersonalFields,
} from "./onboarding-fields";
import {
  INITIAL_ONBOARDING_VALUES,
  ONBOARDING_FIELD_ORDER,
  buildOnboardingPayload,
  isMinorBirthDate,
  toBrazilianUf,
  validateOnboarding,
  type OnboardingErrors,
  type OnboardingValues,
} from "./onboarding-model";
import {
  NETWORK_ERROR,
  isAbortError,
  parsePublicApiError,
  readJson,
  type PublicApiError,
} from "./public-api";
import { PublicLinkStatus, problemFromApiError } from "./public-link-status";
import { PublicPageShell } from "./public-page-shell";
import { useCepLookup, type CepAddress } from "./use-cep-lookup";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { timedFetch } from "@/lib/client/timed-fetch";

interface OnboardingFormProps {
  readonly token: string;
  /** The clinic that issued the link; `null` when the token finds none. */
  readonly clinicName: string | null;
  readonly platformName: string;
}

const linkResponseSchema = z.object({
  data: z.object({
    clinicName: z.string(),
    expectedName: z.string().nullable(),
    expiresAt: z.string(),
  }),
});

type ValidatedLink = z.infer<typeof linkResponseSchema>["data"];

const submitResponseSchema = z.object({ data: z.object({ status: z.string().optional() }) });

type PageState =
  | { readonly kind: "validating" }
  | { readonly kind: "ready"; readonly link: ValidatedLink }
  | { readonly kind: "invalid"; readonly error: PublicApiError }
  | { readonly kind: "submitted"; readonly link: ValidatedLink; readonly existing: boolean };

const INVALID_FALLBACK = "Este link de pré-cadastro já foi utilizado ou expirou.";

function formatExpiryBahia(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function OnboardingForm({ token, clinicName, platformName }: OnboardingFormProps) {
  const [pageState, setPageState] = useState<PageState>({ kind: "validating" });
  const [values, setValues] = useState<OnboardingValues>(INITIAL_ONBOARDING_VALUES);
  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [addressIbgeCode, setAddressIbgeCode] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const isMinor = useMemo(
    () => values.birthDate.length === 10 && isMinorBirthDate(values.birthDate),
    [values.birthDate],
  );

  const update = useCallback<UpdateOnboardingValue>((key, value) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!(key in current)) return current;
      const next: Record<string, string> = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const fillAddress = useCallback((address: CepAddress) => {
    const uf = toBrazilianUf(address.uf.trim().toUpperCase());
    setValues((current) => ({
      ...current,
      addressStreet: address.street.trim().length > 0 ? address.street : current.addressStreet,
      addressNeighborhood:
        address.neighborhood.trim().length > 0 ? address.neighborhood : current.addressNeighborhood,
      addressCity: address.city.trim().length > 0 ? address.city : current.addressCity,
      addressUf: uf ?? current.addressUf,
    }));
    const ibgeDigits = stripNonDigits(address.ibgeCode);
    setAddressIbgeCode(ibgeDigits.length === 7 ? ibgeDigits : null);
  }, []);

  const cepLookup = useCepLookup(values.addressCep, fillAddress);

  useEffect(() => {
    const controller = new AbortController();

    async function validateToken(): Promise<void> {
      try {
        const response = await timedFetch(`/api/public/cadastro/${encodeURIComponent(token)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJson(response);

        if (!response.ok) {
          setPageState({
            kind: "invalid",
            error: parsePublicApiError(response.status, payload, INVALID_FALLBACK),
          });
          return;
        }

        const parsed = linkResponseSchema.safeParse(payload);
        if (!parsed.success) {
          setPageState({
            kind: "invalid",
            error: parsePublicApiError(500, null, "Não foi possível validar este link."),
          });
          return;
        }

        const expectedName = parsed.data.data.expectedName?.trim() ?? "";
        if (expectedName.length > 0) {
          setValues((current) =>
            current.fullName.trim().length === 0 ? { ...current, fullName: expectedName } : current,
          );
        }
        setPageState({ kind: "ready", link: parsed.data.data });
      } catch (error: unknown) {
        if (isAbortError(error)) return;
        setPageState({ kind: "invalid", error: NETWORK_ERROR });
      }
    }

    void validateToken();

    return () => {
      controller.abort();
    };
  }, [token]);

  const focusFirstError = (fieldErrors: OnboardingErrors): void => {
    const first =
      ONBOARDING_FIELD_ORDER.find((field) => field in fieldErrors) ?? Object.keys(fieldErrors)[0];
    if (first === undefined) return;
    const element = formRef.current?.elements.namedItem(first);
    if (element instanceof HTMLElement) element.focus();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pageState.kind !== "ready" || submitting) return;
    setFormError(null);

    const clientErrors = validateOnboarding(values, isMinor);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFormError("Revise os campos destacados antes de enviar.");
      focusFirstError(clientErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);

    try {
      const response = await timedFetch(`/api/public/cadastro/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildOnboardingPayload(values, isMinor, addressIbgeCode)),
      });
      const payload = await readJson(response);

      if (!response.ok) {
        const error = parsePublicApiError(
          response.status,
          payload,
          "Não foi possível enviar o pré-cadastro. Verifique os dados informados.",
        );
        if (response.status === 404 || response.status === 410) {
          setPageState({ kind: "invalid", error });
          return;
        }
        const fieldErrors: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.path.length > 0 && !(detail.path in fieldErrors)) {
            fieldErrors[detail.path] = detail.message;
          }
        }
        setErrors(fieldErrors);
        focusFirstError(fieldErrors);
        setFormError(error.message);
        return;
      }

      const parsed = submitResponseSchema.safeParse(payload);
      setPageState({
        kind: "submitted",
        link: pageState.link,
        existing: parsed.success && parsed.data.data.status === "EXISTING_PATIENT",
      });
    } catch {
      setFormError(
        "Erro de conexão ao enviar o pré-cadastro. Verifique sua internet e tente novamente.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const headerClinic =
    pageState.kind === "ready" || pageState.kind === "submitted"
      ? pageState.link.clinicName
      : clinicName;
  const binding: OnboardingBinding = { values, errors, update };

  return (
    <PublicPageShell clinicName={headerClinic} platformName={platformName}>
      {pageState.kind === "validating" ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <LoadingState label="Validando seu link de pré-cadastro" rows={5} />
        </div>
      ) : null}

      {pageState.kind === "invalid" ? (
        <PublicLinkStatus
          subject="cadastro"
          problem={problemFromApiError(pageState.error.status, pageState.error.code)}
          message={pageState.error.message}
          onRetry={() => window.location.reload()}
        />
      ) : null}

      {pageState.kind === "submitted" ? (
        <section className="flex flex-col items-start gap-4 rounded-lg border border-neutral-200 bg-white p-6 sm:p-8">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-success-bg text-success-text">
            <CheckCircleIcon size="lg" />
          </span>
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold text-neutral-900">Pré-cadastro enviado</h1>
            <p className="text-base text-neutral-700">
              Basta informar seu nome na recepção ao chegar.
            </p>
            {pageState.existing ? (
              <p className="text-sm text-neutral-600">
                Seus dados já constavam em nossa base e foram vinculados com segurança para
                confirmação na recepção.
              </p>
            ) : null}
          </div>
          <p className="w-full border-t border-neutral-200 pt-4 text-sm text-neutral-700">
            Você já pode fechar esta página.
          </p>
        </section>
      ) : null}

      {pageState.kind === "ready" ? (
        <section className="rounded-lg border border-neutral-200 bg-white px-5 py-6 sm:p-8">
          <div className="mb-8 flex flex-col gap-2">
            <h1 className="text-2xl font-semibold text-neutral-900">Pré-cadastro do paciente</h1>
            <p className="text-base text-neutral-700">
              Preencha seus dados antes da consulta para agilizar o atendimento na recepção. Os
              campos sem “(opcional)” são obrigatórios.
            </p>
            <p className="flex items-center gap-1.5 text-sm text-neutral-600 tabular-nums">
              <ClockIcon size="sm" />
              Link válido até {formatExpiryBahia(pageState.link.expiresAt)} (horário de Salvador)
            </p>
          </div>

          <form
            method="post"
            ref={formRef}
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-col gap-8"
          >
            <DisabledUntilHydrated>
              <PersonalFields form={binding} />
              {isMinor ? <GuardianFields form={binding} /> : null}
              <ContactFields form={binding} />
              <AddressFields form={binding} cepLookup={cepLookup} />
              <AdditionalFields form={binding} />

              <div className="flex flex-col gap-4 border-t border-neutral-200 pt-6">
                <OnboardingCheckbox form={binding} name="lgpdConsent">
                  Autorizo o tratamento dos meus dados pessoais e de saúde pela{" "}
                  <strong className="font-semibold">{pageState.link.clinicName}</strong>{" "}
                  exclusivamente para fins de cadastro, agendamento e assistência clínica, em
                  conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018).
                </OnboardingCheckbox>

                {formError !== null ? <InlineAlert tone="error">{formError}</InlineAlert> : null}

                <div className="grid">
                  <Button type="submit" variant="primary" loading={submitting}>
                    Enviar pré-cadastro
                  </Button>
                </div>
              </div>
            </DisabledUntilHydrated>
          </form>
        </section>
      ) : null}
    </PublicPageShell>
  );
}
