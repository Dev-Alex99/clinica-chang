"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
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
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="h-1.5 bg-gradient-to-r from-teal-700 via-teal-600 to-emerald-600" />

        <div className="p-8">
          <div className="mb-7 flex flex-col items-center text-center">
            <div
              aria-hidden="true"
              className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-white shadow-xs"
            >
              <svg
                className="h-6 w-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Clínica Chang
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Acesso ao Sistema de Recepção e Prontuário Eletrônico
            </p>
          </div>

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
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                E-mail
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
                className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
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
                className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Entrando..." : "Entrar"}
            </button>
          </form>
        </div>

        <div className="border-t border-slate-100 bg-slate-50/70 px-8 py-3.5 text-center text-xs text-slate-500">
          Acesso restrito a profissionais e equipe autorizada • LGPD, CFM e CFP/CRP
        </div>
      </div>
    </main>
  );
}
