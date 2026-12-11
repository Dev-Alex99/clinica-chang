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
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import { roleSchema } from "@/lib/auth/roles";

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

export interface LoginFormProps {
  /** Platform name (`PLATFORM_NAME`): no clinic is known before signing in. */
  readonly platformName: string;
}

export function LoginForm({ platformName }: LoginFormProps) {
  const router = useRouter();
  const identifierInputRef = useRef<HTMLInputElement | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** Set once the password is accepted and the account asks for its second factor. */
  const [secondFactor, setSecondFactor] = useState<SecondFactorValue | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedIdentifier = identifier.trim();
    if (trimmedIdentifier.length === 0 || password.length === 0) {
      setErrorMessage("Informe seu usuário ou e-mail e sua senha para entrar.");
      identifierInputRef.current?.focus();
      return;
    }
    if (secondFactor !== null && !isSecondFactorComplete(secondFactor)) {
      setErrorMessage(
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
          identifier: trimmedIdentifier,
          email: trimmedIdentifier,
          password,
          ...(secondFactor !== null ? secondFactorPayload(secondFactor) : {}),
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
        if (parsedError.success && parsedError.data.code === "MFA_REQUIRED") {
          setSecondFactor(EMPTY_SECOND_FACTOR);
          return;
        }
        if (
          parsedError.success &&
          parsedError.data.code === "MFA_INVALID" &&
          secondFactor !== null
        ) {
          setSecondFactor({ kind: secondFactor.kind, code: "" });
          setErrorMessage(parsedError.data.error);
          return;
        }
        if (parsedError.success) {
          setErrorMessage(parsedError.data.error);
        } else if (response.status === 401) {
          setErrorMessage("Usuário, e-mail ou senha inválidos. Verifique suas credenciais.");
        } else if (response.status === 422 || response.status === 400) {
          setErrorMessage("Dados de acesso inválidos. Informe seu usuário ou e-mail e sua senha.");
        } else {
          setErrorMessage("Não foi possível autenticar no momento. Tente novamente.");
        }
        identifierInputRef.current?.focus();
        return;
      }

      const parsedSuccess = loginSuccessSchema.safeParse(rawBody);
      if (!parsedSuccess.success) {
        setErrorMessage("Resposta inesperada do servidor ao autenticar.");
        identifierInputRef.current?.focus();
        return;
      }

      const roles = parsedSuccess.data.actor.roles;
      const isReceptionOrAdmin = roles.includes("SECRETARY") || roles.includes("ADMIN");

      const home = isReceptionOrAdmin ? "/recepcao" : "/atendimento";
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
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede e tente novamente.");
      identifierInputRef.current?.focus();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-page)] px-4 py-8">
      <div className="w-full max-w-[400px] overflow-hidden rounded-2xl border border-[var(--brand-aqua-border)] bg-white shadow-[0_8px_24px_rgba(38,53,71,0.07)]">
        {/* Coastal-aqua brand header band */}
        <div className="border-b border-[var(--brand-aqua-border)] bg-gradient-to-br from-[#9ED8DF] via-[#BCE6EB] to-[#D7F1F4] px-6 py-5 text-center">
          <div className="flex flex-col items-center">
            <ClinicaChangLogo variant="full" name={platformName} />
            <h1 className="sr-only">{platformName} — Acesso ao Sistema</h1>
            <p className="mt-2 text-xs font-medium text-[#263547]/85">
              Gestão Clínica, Recepção e Prontuário Eletrônico
            </p>
          </div>
        </div>

        {/* Form body */}
        <div className="space-y-4 p-6">
          {errorMessage !== null && (
            <div
              id="login-error"
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}

          <form
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            className="space-y-4"
            noValidate
          >
            <div>
              <label
                htmlFor="login-identifier"
                className="mb-1.5 block text-sm font-semibold text-[#263547]"
              >
                Usuário ou E-mail
              </label>
              <input
                ref={identifierInputRef}
                id="login-identifier"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
                aria-invalid={errorMessage !== null || undefined}
                aria-describedby={errorMessage !== null ? "login-error" : undefined}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder="adalfa"
                className="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#263547] placeholder:text-slate-500 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/25"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-sm font-semibold text-[#263547]"
              >
                Senha
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
                  aria-invalid={errorMessage !== null || undefined}
                  aria-describedby={errorMessage !== null ? "login-error" : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Digite sua senha"
                  className="block min-h-10 w-full rounded-lg border border-slate-300 bg-white py-2 pr-11 pl-3.5 text-sm text-[#263547] placeholder:text-slate-500 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/25"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  className="absolute inset-y-0 right-0 inline-flex items-center justify-center rounded-r-lg px-3 text-slate-500 transition-colors hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                >
                  {showPassword ? (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {secondFactor !== null && (
              <SecondFactorField
                value={secondFactor}
                onChange={setSecondFactor}
                disabled={isSubmitting}
              />
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting
                ? "Entrando..."
                : secondFactor !== null
                  ? "Verificar e entrar"
                  : "Entrar no sistema"}
            </button>
          </form>
        </div>

        {/* Clinic footer */}
        <div className="border-t border-[var(--brand-aqua-border)]/70 bg-[#F4FAFB] px-6 py-2.5 text-center text-xs text-[#263547]/75">
          {platformName}
        </div>
      </div>
    </main>
  );
}
