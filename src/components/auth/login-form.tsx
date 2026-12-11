"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import {
  EMPTY_SECOND_FACTOR,
  isSecondFactorComplete,
  SecondFactorField,
  secondFactorPayload,
} from "@/components/auth/second-factor-field";
import type { SecondFactorValue } from "@/components/auth/second-factor-field";
import { CuraDeskLogo } from "@/components/brand/curadesk-logo";
import { roleSchema } from "@/lib/auth/roles";
import { notifySessionRestored } from "@/lib/client/session-store";

const loginSuccessSchema = z.object({
  actor: z.object({
    userId: z.string(),
    roles: z.array(roleSchema),
  }),
  mustChangePassword: z.boolean(),
  mfaSetupRequired: z.boolean(),
  clinicSelectionRequired: z.boolean(),
});

const loginErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

const WRONG_CREDENTIALS = "E-mail ou senha incorretos. Tente novamente.";

const FIELD_CLASS =
  "block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-[15px] text-neutral-950 placeholder:text-neutral-500 transition-colors hover:border-neutral-400 focus:border-primary-600 focus:outline-none focus:ring-3 focus:ring-accent/55 aria-invalid:border-danger-600 aria-invalid:focus:ring-danger-200";

interface FieldErrors {
  readonly email?: string;
  readonly password?: string;
}

export interface LoginFormProps {
  /** Platform name (`PLATFORM_NAME`): no clinic is known before signing in. */
  readonly platformName: string;
}

function AlertIcon({ className }: { readonly className: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 6.25V10.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="10" cy="13.4" r="0.95" fill="currentColor" />
    </svg>
  );
}

function FieldError({ id, message }: { readonly id: string; readonly message: string }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium text-danger-700">
      <AlertIcon className="mt-px h-4 w-4 shrink-0" />
      {message}
    </p>
  );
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

export function LoginForm({ platformName }: LoginFormProps) {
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
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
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
        if (code === "MFA_REQUIRED") {
          setSecondFactor(EMPTY_SECOND_FACTOR);
          return;
        }
        if (code === "MFA_INVALID" && parsedError.success && secondFactor !== null) {
          setSecondFactor({ kind: secondFactor.kind, code: "" });
          setFormError(parsedError.data.error);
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

      const parsedSuccess = loginSuccessSchema.safeParse(rawBody);
      if (!parsedSuccess.success) {
        fail("Resposta inesperada do servidor ao entrar. Tente novamente.", false);
        return;
      }

      const roles = parsedSuccess.data.actor.roles;
      const isReceptionOrAdmin = roles.includes("SECRETARY") || roles.includes("ADMIN");

      const home = isReceptionOrAdmin ? "/recepcao" : "/atendimento";
      // A new session period: a 401 that the previous session's requests got after its logout
      // (the page is not reloaded in between) must not open the re-login dialog in this one.
      notifySessionRestored();
      // The new password comes first; /trocar-senha then leads on to the clinic picker (several
      // clinics) or to a pending MFA enrollment, which depends on the roles of the chosen clinic.
      router.push(
        parsedSuccess.data.mustChangePassword
          ? "/trocar-senha"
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

  const emailInvalid = fieldErrors.email !== undefined || credentialsRejected;
  const passwordInvalid = fieldErrors.password !== undefined || credentialsRejected;
  const describedBy = (fieldErrorId: string | null): string | undefined => {
    const ids = [fieldErrorId, credentialsRejected ? "login-error" : null].filter(
      (id): id is string => id !== null,
    );
    return ids.length > 0 ? ids.join(" ") : undefined;
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-neutral-50 px-4 py-10">
      <div className="w-full max-w-[400px] rounded-2xl border border-neutral-200 bg-white px-6 pt-8 pb-7 shadow-[0_1px_2px_rgba(20,26,24,0.04),0_16px_40px_-20px_rgba(20,26,24,0.18)] sm:px-8">
        <CuraDeskLogo className="h-9 w-auto" />

        <h1 className="mt-9 font-display text-2xl font-semibold text-neutral-950">Entrar</h1>
        <p className="mt-1.5 text-sm text-neutral-600">Acesse o prontuário da sua clínica.</p>

        {formError !== null && (
          <div
            id="login-error"
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-bg px-3.5 py-3 text-sm font-medium text-danger-text"
          >
            <AlertIcon className="mt-px h-[18px] w-[18px] shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="mt-6 space-y-5"
          noValidate
        >
          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-sm font-medium text-neutral-900"
            >
              E-mail
            </label>
            <input
              ref={emailInputRef}
              id="login-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              required
              aria-invalid={emailInvalid || undefined}
              aria-describedby={describedBy(
                fieldErrors.email !== undefined ? "login-email-error" : null,
              )}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="seu.email@clinica.com.br"
              className={FIELD_CLASS}
            />
            {fieldErrors.email !== undefined && (
              <FieldError id="login-email-error" message={fieldErrors.email} />
            )}
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-sm font-medium text-neutral-900"
            >
              Senha
            </label>
            <div className="relative">
              <input
                ref={passwordInputRef}
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                aria-invalid={passwordInvalid || undefined}
                aria-describedby={describedBy(
                  fieldErrors.password !== undefined ? "login-password-error" : null,
                )}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={`${FIELD_CLASS} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((previous) => !previous)}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                aria-controls="login-password"
                className="absolute inset-y-1 right-1 inline-flex w-10 items-center justify-center rounded-md text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
              >
                <EyeIcon open={!showPassword} />
              </button>
            </div>
            {fieldErrors.password !== undefined && (
              <FieldError id="login-password-error" message={fieldErrors.password} />
            )}
          </div>

          {secondFactor !== null && (
            <div className="space-y-3">
              <SecondFactorField
                value={secondFactor}
                onChange={setSecondFactor}
                disabled={isSubmitting}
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
                    className="size-4 shrink-0 rounded border-neutral-400 accent-primary-600 focus-visible:ring-2 focus-visible:ring-primary-600"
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

          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary-600 px-4 py-2 text-[15px] font-semibold text-white shadow-[0_1px_2px_rgba(1,60,39,0.2)] transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Entrando…" : secondFactor !== null ? "Verificar e entrar" : "Entrar"}
          </button>
        </form>
      </div>

      <p className="mt-6 text-center text-xs text-neutral-600">
        {platformName} · Gestão clínica e prontuário eletrônico
      </p>
    </main>
  );
}
