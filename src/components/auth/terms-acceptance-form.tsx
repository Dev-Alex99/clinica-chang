"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { AuthCard, AuthPage } from "@/components/auth/auth-page";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Button } from "@/components/ui/button";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { InlineAlert } from "@/components/ui/inline-alert";
import { safeNextPath } from "@/lib/auth/next-path";
import { timedFetch } from "@/lib/client/timed-fetch";
import {
  PLATFORM_TERMS_ACCEPTANCE_LABEL,
  type PlatformTerms,
} from "@/lib/privacy/platform-terms-content";

const acceptanceSuccessSchema = z.object({
  accepted: z.literal(true),
  termsVersion: z.string(),
  mustChangePassword: z.boolean(),
  needsClinicSelection: z.boolean(),
  mfaSetupRequired: z.boolean(),
  nextPath: z.string().min(1),
});

const acceptanceErrorSchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.string(),
  }),
});

export interface TermsAcceptanceFormProps {
  readonly platformName: string;
  readonly terms: PlatformTerms;
  /** Optional validated `?next=` destination to return to once all gates are cleared. */
  readonly nextPath?: string | null;
}

export function TermsAcceptanceForm({
  platformName,
  terms,
  nextPath = null,
}: TermsAcceptanceFormProps) {
  const router = useRouter();
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    if (!accepted) {
      setErrorMessage("Marque a opção de concordância com os Termos de Uso para continuar.");
      checkboxRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await timedFetch("/api/auth/terms-acceptance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          version: terms.version,
          accepted: true,
          ...(nextPath !== null ? { nextPath } : {}),
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        if (response.status === 401) {
          router.push("/login");
          router.refresh();
          return;
        }
        const parsedError = acceptanceErrorSchema.safeParse(rawBody);
        if (parsedError.success && parsedError.data.error.code === "PASSWORD_CHANGE_REQUIRED") {
          router.push("/trocar-senha");
          router.refresh();
          return;
        }
        setErrorMessage(
          parsedError.success
            ? parsedError.data.error.message
            : "Não foi possível registrar sua aceitação. Tente novamente.",
        );
        return;
      }

      const parsedSuccess = acceptanceSuccessSchema.safeParse(rawBody);
      if (!parsedSuccess.success) {
        setErrorMessage("Resposta inesperada do servidor. Tente novamente.");
        return;
      }

      const destination = safeNextPath(parsedSuccess.data.nextPath) ?? "/";
      router.push(destination);
      router.refresh();
    } catch {
      setErrorMessage("Sem conexão com o servidor. Verifique sua rede e tente novamente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthPage platformName={platformName} width="lg">
      <AuthCard
        level={1}
        title={terms.title}
        description="Leia os termos abaixo e confirme sua concordância para continuar usando a plataforma."
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-800">
              {terms.versionLabel} · {terms.updatedAtLabel}
            </span>
            <span className="text-xs text-neutral-600">Código da versão: {terms.version}</span>
          </div>

          <InlineAlert tone="info">{terms.draftNotice}</InlineAlert>

          <div
            role="region"
            aria-label="Texto dos Termos de Uso da Plataforma"
            tabIndex={0}
            className="flex max-h-[52vh] flex-col gap-5 overflow-y-auto rounded-lg border border-neutral-200 bg-neutral-50 p-5 text-sm leading-relaxed text-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
          >
            <div className="flex flex-col gap-3">
              {terms.intro.map((paragraph) => (
                <p key={paragraph} className="text-pretty">
                  {paragraph}
                </p>
              ))}
            </div>

            {terms.sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                aria-labelledby={`terms-${section.id}-title`}
                className="flex flex-col gap-2"
              >
                <h2
                  id={`terms-${section.id}-title`}
                  className="font-display text-base font-semibold text-neutral-950"
                >
                  {section.title}
                </h2>
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="text-pretty">
                    {paragraph}
                  </p>
                ))}
                {section.items === undefined ? null : (
                  <ul className="flex list-disc flex-col gap-1.5 pl-5">
                    {section.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                {(section.closing ?? []).map((paragraph) => (
                  <p key={paragraph} className="text-pretty">
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}

            <p className="border-t border-neutral-200 pt-3 text-xs text-neutral-600">
              {terms.footer}
            </p>
          </div>

          <noscript>
            <InlineAlert tone="warning">
              Ative o JavaScript para aceitar os Termos de Uso.
            </InlineAlert>
          </noscript>

          <form
            method="post"
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            className="flex flex-col gap-4"
            noValidate
          >
            <DisabledUntilHydrated>
              {errorMessage !== null && (
                <div id="terms-acceptance-error">
                  <InlineAlert tone="error">{errorMessage}</InlineAlert>
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 bg-white p-3.5 text-sm font-medium text-neutral-900 transition-colors hover:border-neutral-300">
                <input
                  ref={checkboxRef}
                  type="checkbox"
                  name="accepted"
                  checked={accepted}
                  disabled={isSubmitting}
                  aria-invalid={errorMessage !== null && !accepted ? true : undefined}
                  aria-describedby={errorMessage !== null ? "terms-acceptance-error" : undefined}
                  onChange={(event) => {
                    setAccepted(event.target.checked);
                    if (event.target.checked) {
                      setErrorMessage(null);
                    }
                  }}
                  className="mt-0.5 size-4 shrink-0 rounded-md border-neutral-400 accent-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                />
                <span>{PLATFORM_TERMS_ACCEPTANCE_LABEL}</span>
              </label>

              <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center sm:justify-between">
                <Button type="submit" variant="primary" loading={isSubmitting}>
                  Aceitar e continuar
                </Button>
                <SignOutButton
                  onSignedOut={() => {
                    router.push("/login");
                    router.refresh();
                  }}
                />
              </div>
            </DisabledUntilHydrated>
          </form>
        </div>
      </AuthCard>
    </AuthPage>
  );
}
