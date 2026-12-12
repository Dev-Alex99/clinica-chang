"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { DisabledUntilHydrated } from "@/components/ui/hydration";

const MIN_LENGTH = 10;
const errorSchema = z.object({ error: z.string() });

const FIELDS = [
  { key: "currentPassword", label: "Senha atual", autoComplete: "current-password" },
  { key: "newPassword", label: "Nova senha", autoComplete: "new-password" },
  { key: "confirmation", label: "Confirmar nova senha", autoComplete: "new-password" },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];
type Values = Readonly<Record<FieldKey, string>>;

const EMPTY: Values = { currentPassword: "", newPassword: "", confirmation: "" };

export interface ChangePassword {
  readonly values: Values;
  readonly setValue: (key: FieldKey, value: string) => void;
  readonly errorMessage: string | null;
  readonly isSubmitting: boolean;
  readonly isDone: boolean;
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
}

/** The state and the POST /api/auth/password call behind the dialog and the /trocar-senha page. */
export function useChangePassword(): ChangePassword {
  const [values, setValues] = useState<Values>(EMPTY);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDone, setIsDone] = useState(false);

  async function save(): Promise<void> {
    const { currentPassword, newPassword, confirmation } = values;
    if (currentPassword.length === 0) {
      setErrorMessage("Informe a senha atual.");
      return;
    }
    if (newPassword.length < MIN_LENGTH) {
      setErrorMessage(`A nova senha deve ter no mínimo ${MIN_LENGTH} caracteres.`);
      return;
    }
    if (newPassword !== confirmation) {
      setErrorMessage("A confirmação não confere com a nova senha.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch("/api/auth/password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!response.ok) {
        const parsed = errorSchema.safeParse(await response.json().catch(() => null));
        setErrorMessage(parsed.success ? parsed.data.error : "Não foi possível alterar a senha.");
        return;
      }
      setIsDone(true);
    } catch {
      setErrorMessage("Erro de conexão ao alterar a senha.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return {
    values,
    setValue: (key, value) => {
      setValues((previous) => ({ ...previous, [key]: value }));
    },
    errorMessage,
    isSubmitting,
    isDone,
    submit: (event) => {
      event.preventDefault();
      void save();
    },
  };
}

export interface ChangePasswordFieldsProps {
  /** The form's id, so a submit button outside it (a dialog footer) can submit it. */
  readonly formId: string;
  readonly state: ChangePassword;
}

/** The three password fields and the error, as one `<form>`; the caller places the buttons. */
export function ChangePasswordFields({ formId, state }: ChangePasswordFieldsProps) {
  return (
    <form
      method="post"
      id={formId}
      noValidate
      onSubmit={state.submit}
      className="flex flex-col gap-4"
    >
      <DisabledUntilHydrated>
        {state.errorMessage !== null && (
          <InlineAlert tone="error">{state.errorMessage}</InlineAlert>
        )}
        {FIELDS.map((field, index) => (
          <Field
            key={field.key}
            label={field.label}
            hint={field.key === "newPassword" ? `Mínimo de ${MIN_LENGTH} caracteres.` : undefined}
          >
            {(control) => (
              <input
                {...control}
                {...(index === 0 ? { "data-autofocus": true } : {})}
                type="password"
                name={field.key}
                autoComplete={field.autoComplete}
                required
                disabled={state.isSubmitting}
                value={state.values[field.key]}
                onChange={(event) => {
                  state.setValue(field.key, event.target.value);
                }}
              />
            )}
          </Field>
        ))}
      </DisabledUntilHydrated>
    </form>
  );
}
