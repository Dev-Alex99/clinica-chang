"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { timedFetch } from "@/lib/client/timed-fetch";

export interface InvitationCodeFormProps {
  /** Full page navigation once the invitation is accepted. */
  readonly navigate: (path: string) => void;
}

const acceptedSchema = z.object({ data: z.object({ mfaSetupRequired: z.boolean() }) });
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/**
 * "Usar código de convite" (spec 02, ticket 14): the signed-in professional types the code a
 * clinic's admin handed over; the clinic picker frames it as its own block (spec 05, ticket 14). When the account already works in another clinic the server asks for a new
 * password, and the form then shows the password fields.
 */
export function InvitationCodeForm({ navigate }: InvitationCodeFormProps) {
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
      const response = await timedFetch("/api/auth/invitations", {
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
    <form
      method="post"
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <DisabledUntilHydrated>
        {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}

        <Field label="Código do convite">
          {(control) => (
            <input
              {...control}
              className={`${control.className} font-mono tracking-widest`}
              name="code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          )}
        </Field>

        {needsNewPassword && (
          <>
            <Field label="Senha atual">
              {(control) => (
                <input
                  {...control}
                  type="password"
                  name="currentPassword"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              )}
            </Field>
            <Field label="Nova senha">
              {(control) => (
                <input
                  {...control}
                  type="password"
                  name="newPassword"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              )}
            </Field>
          </>
        )}

        <div className="grid">
          <Button type="submit" variant="primary" loading={isSubmitting}>
            Aceitar convite
          </Button>
        </div>
      </DisabledUntilHydrated>
    </form>
  );
}
