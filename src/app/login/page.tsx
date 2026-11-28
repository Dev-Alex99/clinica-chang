"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import { roleSchema } from "@/lib/auth/roles";

const loginSuccessSchema = z.object({
  actor: z.object({
    userId: z.string(),
    roles: z.array(roleSchema),
  }),
});

const loginErrorSchema = z.object({
  error: z.string(),
});

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedIdentifier = identifier.trim();
    if (trimmedIdentifier.length === 0 || password.length === 0) {
      setErrorMessage("Informe seu usuário ou e-mail e sua senha para entrar.");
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
        if (parsedError.success) {
          setErrorMessage(parsedError.data.error);
        } else if (response.status === 401) {
          setErrorMessage("Usuário, e-mail ou senha inválidos. Verifique suas credenciais.");
        } else if (response.status === 422 || response.status === 400) {
          setErrorMessage("Dados de acesso inválidos. Informe seu usuário ou e-mail e sua senha.");
        } else {
          setErrorMessage("Não foi possível autenticar no momento. Tente novamente.");
        }
        return;
      }

      const parsedSuccess = loginSuccessSchema.safeParse(rawBody);
      if (!parsedSuccess.success) {
        setErrorMessage("Resposta inesperada do servidor ao autenticar.");
        return;
      }

      const roles = parsedSuccess.data.actor.roles;
      const isReceptionOrAdmin =
        roles.includes("SECRETARY") || roles.includes("ADMIN");

      router.push(isReceptionOrAdmin ? "/recepcao" : "/atendimento");
      router.refresh();
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede e tente novamente.");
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
            <ClinicaChangLogo variant="full" />
            <h1 className="sr-only">Clínica Chang — Acesso ao Sistema</h1>
            <p className="mt-2 text-xs font-medium text-[#263547]/85">
              Gestão Clínica, Recepção e Prontuário Eletrônico
            </p>
          </div>
        </div>

        {/* Form body */}
        <div className="space-y-4 p-6">
          {errorMessage !== null && (
            <div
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
                id="login-identifier"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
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
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Digite sua senha"
                className="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#263547] placeholder:text-slate-500 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/25"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Entrando..." : "Entrar no sistema"}
            </button>
          </form>
        </div>

        {/* Clinic footer */}
        <div className="border-t border-[var(--brand-aqua-border)]/70 bg-[#F4FAFB] px-6 py-2.5 text-center text-xs text-[#263547]/75">
          Clínica Chang • Pau Brasil, BA
        </div>
      </div>
    </main>
  );
}
