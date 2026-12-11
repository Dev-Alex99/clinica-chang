"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";

export interface CredentialsTargetUser {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
}

interface CredentialsDialogProps {
  readonly user: CredentialsTargetUser;
  readonly onClose: () => void;
  /** Called with a pt-BR success message after the server accepted the change. */
  readonly onDone: (message: string) => void;
}

const INPUT_CLASS =
  "mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60";

interface CredentialsDialogFrameProps {
  readonly title: string;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly submitLabel: string;
  readonly onClose: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly children: ReactNode;
}

function CredentialsDialogFrame(props: CredentialsDialogFrameProps) {
  const titleId = useId();
  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={props.onClose}
      busy={props.busy}
      dismissOnBackdrop
      className="max-w-sm rounded-2xl border-neutral-200 p-5"
    >
      <h3
        id={titleId}
        className="border-b border-neutral-100 pb-3 text-base font-bold text-neutral-900"
      >
        {props.title}
      </h3>
      <form noValidate onSubmit={props.onSubmit} className="mt-3 space-y-3">
        {props.children}
        {props.errorMessage !== null && (
          <div
            role="alert"
            className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-900"
          >
            {props.errorMessage}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 border-t border-neutral-100 pt-3">
          <button
            data-dialog-dismiss
            type="button"
            disabled={props.busy}
            onClick={props.onClose}
            className="inline-flex min-h-8 items-center rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-neutral-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={props.busy}
            className="inline-flex min-h-8 items-center rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-60"
          >
            {props.busy ? "Salvando..." : props.submitLabel}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

/**
 * Sets a temporary password. The owner must replace it at the next login, and their
 * second factor stays in place, so knowing the password alone does not let anyone in.
 */
export function ResetPasswordDialog({ user, onClose, onDone }: CredentialsDialogProps) {
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (password.length < 10) {
      setErrorMessage("A nova senha deve ter no mínimo 10 caracteres.");
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/admin/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: password }),
      });
      if (!response.ok) {
        const json: unknown = await response.json().catch(() => null);
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível redefinir a senha do usuário."),
        );
        return;
      }
      onDone(`Senha de ${user.fullName} redefinida com sucesso.`);
    } catch {
      setErrorMessage("Erro de comunicação ao redefinir a senha.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <CredentialsDialogFrame
      title="Redefinir Senha"
      busy={isSaving}
      errorMessage={errorMessage}
      submitLabel="Salvar Nova Senha"
      onClose={onClose}
      onSubmit={(event) => void handleSubmit(event)}
    >
      <p className="text-xs text-neutral-600">
        Definir nova senha de acesso para{" "}
        <strong className="text-neutral-900">{user.fullName}</strong> ({user.email}). A verificação
        em duas etapas do usuário continua valendo.
      </p>
      <label className="block text-[11px] font-semibold text-neutral-900">
        Nova senha <span className="text-danger-600">*</span>
        <input
          data-autofocus
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Mínimo 10 caracteres"
          className={INPUT_CLASS}
        />
      </label>
    </CredentialsDialogFrame>
  );
}

/** Clears another user's second factor (lost phone); the admin confirms with their own code. */
export function ResetMfaDialog({ user, onClose, onDone }: CredentialsDialogProps) {
  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setErrorMessage("Digite o código de 6 dígitos do seu aplicativo autenticador.");
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(
        `/api/v1/admin/users/${encodeURIComponent(user.id)}/mfa-reset`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: code.trim() }),
        },
      );
      if (!response.ok) {
        const json: unknown = await response.json().catch(() => null);
        setCode("");
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível redefinir a verificação em duas etapas."),
        );
        return;
      }
      onDone(
        `Verificação em duas etapas de ${user.fullName} redefinida. As sessões do usuário foram encerradas.`,
      );
    } catch {
      setErrorMessage("Erro de comunicação ao redefinir a verificação em duas etapas.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <CredentialsDialogFrame
      title="Redefinir verificação em duas etapas"
      busy={isSaving}
      errorMessage={errorMessage}
      submitLabel="Redefinir"
      onClose={onClose}
      onSubmit={(event) => void handleSubmit(event)}
    >
      <p className="text-xs text-neutral-600">
        <strong className="text-neutral-900">{user.fullName}</strong> ({user.email}) deixará de usar
        o aplicativo autenticador atual e terá as sessões encerradas. Se o perfil exigir, a
        configuração será pedida no próximo login.
      </p>
      <label className="block text-[11px] font-semibold text-neutral-900">
        Seu código de verificação <span className="text-danger-600">*</span>
        <input
          data-autofocus
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
          className={`${INPUT_CLASS} font-mono tracking-[0.2em]`}
        />
      </label>
    </CredentialsDialogFrame>
  );
}
