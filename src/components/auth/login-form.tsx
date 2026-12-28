"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import {
  EMPTY_SECOND_FACTOR,
  isSecondFactorComplete,
  SecondFactorField,
  secondFactorPayload,
} from "@/components/auth/second-factor-field";
import type { SecondFactorValue } from "@/components/auth/second-factor-field";
import { AuthCard, AuthPage } from "@/components/auth/auth-page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { homePathFor } from "@/lib/auth/home-path";
import { loginSecondFactorStepSchema } from "@/lib/auth/login-step";
import { safeNextPath, termsAcceptancePathFor } from "@/lib/auth/next-path";
import { roleSchema } from "@/lib/auth/roles";
import { notifySessionRestored } from "@/lib/client/session-store";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { timedFetch } from "@/lib/client/timed-fetch";

const loginSuccessSchema = z.object({
  actor: z.object({
    userId: z.string(),
    roles: z.array(roleSchema),
  }),
  mustChangePassword: z.boolean(),
  termsAcceptanceRequired: z.boolean(),
  mfaSetupRequired: z.boolean(),
  clinicSelectionRequired: z.boolean(),
});

const loginErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

const WRONG_CREDENTIALS = "E-mail ou senha incorretos. Tente novamente.";

interface FieldErrors {
  readonly email?: string;
  readonly password?: string;
}

export interface LoginFormProps {
  /** Platform name (`PLATFORM_NAME`): no clinic is known before signing in. */
  readonly platformName: string;
  /** `?next=`: the page that sent the user here, opened instead of the home when it is internal. */
  readonly nextPath?: string | null;
}

function EyeIcon({ open }: { readonly open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[18px] w-[18px]"
      aria-hidden="true"
    >
      {open ? (
        <>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : (
        <>
          <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.4 3.3" />
          <path d="M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.6-.6 5-1.5" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          <path d="m3 3 18 18" />
        </>
      )}
    </svg>
  );
}

export function LoginForm({ platformName, nextPath = null }: LoginFormProps) {
  const router = useRouter();
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  /** A failure of the whole attempt (wrong credentials, network), announced as an alert. */
  const [formError, setFormError] = useState<string | null>(null);
  const [credentialsRejected, setCredentialsRejected] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Set once the password is accepted and the account asks for its second factor. */
  const [secondFactor, setSecondFactor] = useState<SecondFactorValue | null>(null);
  /** "Lembrar este dispositivo por 30 dias": unchecked until the user asks for it. */
  const [rememberDevice, setRememberDevice] = useState(false);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  /**
   * Set when the code must be retyped (missing or rejected). The field is disabled while the
   * request runs, so the focus moves to it once it is enabled again, with a rejected code
   * selected so that typing replaces it.
   */
  const [codeFocus, setCodeFocus] = useState<{ readonly select: boolean } | null>(null);

  useEffect(() => {
    if (codeFocus === null || isSubmitting) return;
    const field = codeInputRef.current;
    field?.focus();
    if (codeFocus.select) field?.select();
    setCodeFocus(null);
  }, [codeFocus, isSubmitting]);

  function fail(message: string, rejected: boolean): void {
    setFormError(message);
    setCredentialsRejected(rejected);
    emailInputRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setCredentialsRejected(false);

    const trimmedEmail = email.trim();
    const missing: FieldErrors = {
      ...(trimmedEmail.length === 0 ? { email: "Informe seu e-mail." } : {}),
      ...(password.length === 0 ? { password: "Informe sua senha." } : {}),
    };
    setFieldErrors(missing);
    if (missing.email !== undefined || missing.password !== undefined) {
      (missing.email !== undefined ? emailInputRef : passwordInputRef).current?.focus();
      return;
    }
    if (secondFactor !== null && !isSecondFactorComplete(secondFactor)) {
      setFormError(
        secondFactor.kind === "totp"
          ? "Digite o código de 6 dígitos do aplicativo autenticador."
          : "Digite o código de recuperação completo.",
      );
      setCodeFocus({ select: secondFactor.code.length > 0 });
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await timedFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          email: trimmedEmail,
          password,
          ...(secondFactor !== null
            ? { ...secondFactorPayload(secondFactor), rememberDevice }
            : {}),
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedError = loginErrorSchema.safeParse(rawBody);
        const code = parsedError.success ? parsedError.data.code : undefined;
        if (code === "MFA_INVALID" && parsedError.success && secondFactor !== null) {
          setFormError(parsedError.data.error);
          setCodeFocus({ select: true });
          return;
        }
        if (response.status === 401) {
          fail(WRONG_CREDENTIALS, true);
        } else if (parsedError.success) {
          fail(parsedError.data.error, false);
        } else {
          fail("Não foi possível entrar agora. Tente novamente em instantes.", false);
        }
        return;
      }

      // The password is right and the account has a second factor: a step, not an error.
      if (loginSecondFactorStepSchema.safeParse(rawBody).success) {
        setSecondFactor(EMPTY_SECOND_FACTOR);
        return;
      }

      const parsedSuccess = loginSuccessSchema.safeParse(rawBody);
      if (!parsedSuccess.success) {
        fail("Resposta inesperada do servidor ao entrar. Tente novamente.", false);
        return;
      }

      // Validated again here: the prop comes from the address bar, via the page.
      const validatedNext = safeNextPath(nextPath);
      const home = validatedNext ?? homePathFor(parsedSuccess.data.actor.roles);
      // A new session period: a 401 that the previous session's requests got after its logout
      // (the page is not reloaded in between) must not open the re-login dialog in this one.
      notifySessionRestored();
      // Gate order: trocar-senha -> aceitar-termos -> selecionar-clinica -> configurar-mfa -> home.
      router.push(
        parsedSuccess.data.mustChangePassword
          ? "/trocar-senha"
          : parsedSuccess.data.termsAcceptanceRequired
            ? termsAcceptancePathFor(validatedNext)
            : parsedSuccess.data.clinicSelectionRequired
              ? "/selecionar-clinica"
              : parsedSuccess.data.mfaSetupRequired
                ? "/configurar-mfa"
                : home,
      );
      router.refresh();
    } catch {
      fail("Sem conexão com o servidor. Verifique sua rede e tente novamente.", false);
    } finally {
      setIsSubmitting(false);
    }
  }

  /** Wrong credentials mark both fields and point them at the alert that says so. */
  const withRejection = (control: {
    readonly "aria-describedby": string | undefined;
    readonly "aria-invalid": true | undefined;
  }) => ({
    "aria-invalid": control["aria-invalid"] ?? (credentialsRejected ? true : undefined),
    "aria-describedby":
      [control["aria-describedby"], credentialsRejected ? "login-error" : undefined]
        .filter((id) => id !== undefined)
        .join(" ") || undefined,
  });

  return (
    <AuthPage platformName={platformName}>
      <AuthCard level={1} title="Entrar" description="Acesse o prontuário da sua clínica.">
        {/* The fields stay disabled until React hydrates them, which never happens without JS. */}
        <noscript>
          <div className="mb-5">
            <InlineAlert tone="warning">Ative o JavaScript para entrar.</InlineAlert>
          </div>
        </noscript>
        <form
          method="post"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-5"
          noValidate
        >
          <DisabledUntilHydrated>
            {formError !== null && (
              <div id="login-error">
                <InlineAlert tone="error">{formError}</InlineAlert>
              </div>
            )}

            <Field label="E-mail" error={fieldErrors.email}>
              {(control) => (
                <input
                  {...control}
                  {...withRejection(control)}
                  ref={emailInputRef}
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="seu.email@clinica.com.br"
                />
              )}
            </Field>

            <Field label="Senha" error={fieldErrors.password}>
              {(control) => (
                <div className="relative">
                  <input
                    {...control}
                    {...withRejection(control)}
                    ref={passwordInputRef}
                    className={`${control.className} pr-12`}
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    enterKeyHint="done"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((previous) => !previous)}
                    aria-pressed={showPassword}
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    aria-controls={control.id}
                    className="absolute inset-y-0.5 right-0.5 inline-flex w-10 items-center justify-center rounded-md text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600"
                  >
                    <EyeIcon open={!showPassword} />
                  </button>
                </div>
              )}
            </Field>

            {secondFactor !== null && (
              <div className="flex flex-col gap-3">
                <SecondFactorField
                  value={secondFactor}
                  onChange={setSecondFactor}
                  disabled={isSubmitting}
                  inputRef={codeInputRef}
                />
                <div>
                  <label className="flex items-center gap-2.5 text-sm text-neutral-900">
                    <input
                      type="checkbox"
                      name="remember-device"
                      checked={rememberDevice}
                      disabled={isSubmitting}
                      aria-describedby="login-remember-device-hint"
                      onChange={(event) => setRememberDevice(event.target.checked)}
                      className="size-4 shrink-0 rounded-md border-neutral-400 accent-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                    />
                    Lembrar este dispositivo por 30 dias
                  </label>
                  <p
                    id="login-remember-device-hint"
                    className="mt-0.5 pl-6.5 text-xs text-neutral-600"
                  >
                    A senha continua sendo pedida. Não marque em computadores compartilhados.
                  </p>
                </div>
              </div>
            )}

            {/* A grid stretches the button to the card's width without restyling it. */}
            <div className="grid">
              <Button type="submit" variant="primary" loading={isSubmitting}>
                {secondFactor !== null ? "Verificar e entrar" : "Entrar"}
              </Button>
            </div>
          </DisabledUntilHydrated>
        </form>
      </AuthCard>
    </AuthPage>
  );
}
