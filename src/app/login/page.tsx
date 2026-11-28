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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (trimmedEmail.length === 0 || password.length === 0) {
      setErrorMessage("Informe seu e-mail e sua senha para entrar.");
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
          setErrorMessage("E-mail ou senha inválidos. Verifique suas credenciais.");
        } else if (response.status === 422 || response.status === 400) {
          setErrorMessage("Dados de acesso inválidos. Informe um e-mail válido e sua senha.");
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
    <main className="relative flex min-h-screen flex-col items-center justify-center bg-[var(--surface-page)] px-4 py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-64 bg-gradient-to-b from-[#E6F6F8]/80 to-transparent"
      />

      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-[var(--brand-aqua-border)] bg-white shadow-[0_12px_32px_rgba(38,53,71,0.08)]">
        {/* Coastal-aqua brand header band */}
        <div className="relative overflow-hidden border-b border-[var(--brand-aqua-border)] bg-gradient-to-br from-[#9ED8DF] via-[#BCE6EB] to-[#D7F1F4] px-8 py-8 text-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-white/25 blur-xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-10 -left-10 h-28 w-28 rounded-full bg-white/20 blur-xl"
          />

          <div className="relative flex flex-col items-center">
            <ClinicaChangLogo variant="full" className="scale-110" />
            <h1 className="sr-only">Clínica Chang — Acesso ao Sistema</h1>
            <p className="mt-3 text-sm font-medium text-[#263547]/85">
              Gestão Clínica, Recepção e Prontuário Eletrônico
            </p>
          </div>
        </div>

        {/* Form body */}
        <div className="p-8">
          {errorMessage !== null && (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}

          <form
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            className="space-y-5"
            noValidate
          >
            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-sm font-semibold text-[#263547]"
              >
                E-mail profissional
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="nome@clinicachang.com.br"
                className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-[#263547] placeholder:text-slate-400 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-[#263547] placeholder:text-slate-400 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#263547] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Entrando..." : "Entrar no sistema"}
            </button>
          </form>
        </div>

        {/* Bahia / LGPD trust footer */}
        <div className="border-t border-[var(--brand-aqua-border)]/70 bg-[#F4FAFB] px-8 py-3.5 text-center text-xs text-[#263547]/70">
          Clínica Chang • Bahia, Brasil • Acesso restrito em conformidade com LGPD, CFM e CFP/CRP
        </div>
      </div>
    </main>
  );
}
