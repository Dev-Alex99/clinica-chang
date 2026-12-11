"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";

const MIN_LENGTH = 10;
const errorSchema = z.object({ error: z.string() });

const FIELDS = [
  { key: "currentPassword", label: "Senha atual", autoComplete: "current-password" },
  { key: "newPassword", label: "Nova senha", autoComplete: "new-password" },
  { key: "confirmation", label: "Confirmar nova senha", autoComplete: "new-password" },
] as const;

interface ChangePasswordDialogProps {
  readonly onClose: () => void;
  /** Explains why the change is required, when it is not the user's own initiative. */
  readonly notice?: string;
}

export function ChangePasswordDialog({ onClose, notice }: ChangePasswordDialogProps) {
  const titleId = useId();
  const [values, setValues] = useState({ currentPassword: "", newPassword: "", confirmation: "" });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDone, setIsDone] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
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

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onClose}
      busy={isSubmitting}
      className="max-w-sm rounded-2xl border-neutral-200 p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-neutral-900">
        Alterar senha
      </h2>
      {notice !== undefined && !isDone && <p className="mt-2 text-sm text-neutral-700">{notice}</p>}
      {isDone ? (
        <>
          <p role="status" className="mt-2 text-sm font-medium text-success-800">
            Senha alterada com sucesso.
          </p>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Fechar
            </button>
          </div>
        </>
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="mt-3 space-y-3"
        >
          {errorMessage !== null && (
            <p
              role="alert"
              className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm font-medium text-danger-800"
            >
              {errorMessage}
            </p>
          )}
          {FIELDS.map((field) => (
            <label key={field.key} className="block text-sm font-semibold text-neutral-900">
              {field.label}
              <input
                type="password"
                name={field.key}
                autoComplete={field.autoComplete}
                required
                value={values[field.key]}
                onChange={(event) => {
                  const next = event.target.value;
                  setValues((previous) => ({ ...previous, [field.key]: next }));
                }}
                className="mt-1 block min-h-10 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25"
              />
            </label>
          ))}
          <p className="text-xs text-neutral-600">Mínimo de {MIN_LENGTH} caracteres.</p>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              data-dialog-dismiss
              disabled={isSubmitting}
              onClick={onClose}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-10 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar nova senha"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
