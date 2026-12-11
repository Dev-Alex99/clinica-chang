"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";

export interface InvitationCodeFormProps {
  /** Full page navigation once the invitation is accepted. */
  readonly navigate: (path: string) => void;
}

const acceptedSchema = z.object({ data: z.object({ mfaSetupRequired: z.boolean() }) });
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const INPUT_CLASS =
  "mt-1 block min-h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600";

/**
 * "Convites" (spec 02, ticket 14): the signed-in professional types the code a clinic's admin
 * handed over. When the account already works in another clinic the server asks for a new
 * password, and the form then shows the password fields.
 */
export function InvitationCodeForm({ navigate }: InvitationCodeFormProps) {
  const fieldId = useId();
  const [code, setCode] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/auth/invitations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needsNewPassword ? { code, currentPassword, newPassword } : { code }),
      });
      const body: unknown = await response.json().catch(() => null);
      const accepted = acceptedSchema.safeParse(body);
      if (response.ok && accepted.success) {
        navigate(accepted.data.data.mfaSetupRequired ? "/configurar-mfa" : "/");
        return;
      }
      if (response.status === 401) {
        navigate("/login");
        return;
      }
      const parsedError = errorSchema.safeParse(body);
      if (parsedError.success && parsedError.data.error.code === "NEW_PASSWORD_REQUIRED") {
        setNeedsNewPassword(true);
      }
      setErrorMessage(
        parsedError.success
          ? parsedError.data.error.message
          : "Não foi possível aceitar o convite. Tente novamente.",
      );
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede e tente novamente.");
    }
    setIsSubmitting(false);
  }

  return (
    <section
      aria-labelledby={`${fieldId}-title`}
      className="space-y-3 border-t border-neutral-200 pt-4"
    >
      <div>
        <h2 id={`${fieldId}-title`} className="text-base font-bold text-neutral-900">
          Convites
        </h2>
        <p className="mt-1 text-sm text-neutral-900/85">
          Recebeu um código de convite de uma clínica? Informe-o para entrar na equipe dela.
        </p>
      </div>

      {errorMessage !== null && (
        <p
          role="alert"
          className="rounded-lg border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800"
        >
          {errorMessage}
        </p>
      )}

      <form
        className="space-y-3"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <label className="block text-sm font-semibold text-neutral-900">
          Código do convite
          <input
            className={`${INPUT_CLASS} font-mono uppercase tracking-widest`}
            name="code"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={32}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>

        {needsNewPassword && (
          <>
            <label className="block text-sm font-semibold text-neutral-900">
              Senha atual
              <input
                className={INPUT_CLASS}
                type="password"
                name="currentPassword"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </label>
            <label className="block text-sm font-semibold text-neutral-900">
              Nova senha
              <input
                className={INPUT_CLASS}
                type="password"
                name="newPassword"
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </label>
          </>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="min-h-11 w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "Verificando..." : "Aceitar convite"}
        </button>
      </form>
    </section>
  );
}
