"use client";

import { useId, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import {
  EMPTY_SECOND_FACTOR,
  isSecondFactorComplete,
  SecondFactorField,
  secondFactorPayload,
} from "@/components/auth/second-factor-field";
import type { SecondFactorValue } from "@/components/auth/second-factor-field";
import { ModalDialog } from "@/components/shared/modal-dialog";
import {
  getSessionExpiredSnapshot,
  notifySessionRestored,
  subscribeSessionState,
} from "@/lib/client/session-store";
import { signInAgain } from "@/lib/client/sign-in-again";

interface SessionExpiredDialogProps {
  readonly userId: string;
  readonly onLeave: () => void;
}

const INPUT_CLASS =
  "mt-1 block min-h-10 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25";

export function SessionExpiredDialog(props: SessionExpiredDialogProps) {
  const isExpired = useSyncExternalStore(
    subscribeSessionState,
    getSessionExpiredSnapshot,
    () => false,
  );
  return isExpired ? <ReLoginForm {...props} /> : null;
}

function ReLoginForm({ userId, onLeave }: SessionExpiredDialogProps) {
  const titleId = useId();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [secondFactor, setSecondFactor] = useState<SecondFactorValue | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (identifier.trim().length === 0 || password.length === 0) {
      setErrorMessage("Informe seu usuário ou e-mail e sua senha.");
      return;
    }
    if (secondFactor !== null && !isSecondFactorComplete(secondFactor)) {
      setErrorMessage("Informe o código de verificação completo.");
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    const result = await signInAgain(
      identifier.trim(),
      password,
      userId,
      secondFactor !== null ? secondFactorPayload(secondFactor) : undefined,
    );
    setIsSubmitting(false);
    if (result.ok) {
      notifySessionRestored();
    } else if (result.secondFactorRequired === true) {
      setSecondFactor(EMPTY_SECOND_FACTOR);
    } else if (secondFactor !== null) {
      setSecondFactor({ kind: secondFactor.kind, code: "" });
      setErrorMessage(result.message);
    } else {
      setPassword("");
      setErrorMessage(result.message);
    }
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      busy
      onClose={() => {}}
      className="max-w-sm rounded-2xl border-neutral-200 p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-neutral-900">
        Sua sessão expirou
      </h2>
      <p className="mt-1 text-sm text-neutral-900/85">
        Entre novamente para continuar. O que foi digitado nesta tela está preservado; depois,
        repita a última ação.
      </p>
      <form
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-4 space-y-3"
      >
        {errorMessage !== null && (
          <p
            role="alert"
            className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm font-medium text-danger-800"
          >
            {errorMessage}
          </p>
        )}
        <label className="block text-sm font-semibold text-neutral-900">
          Usuário ou E-mail
          <input
            data-autofocus
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={identifier}
            onChange={(event) => {
              setIdentifier(event.target.value);
            }}
            className={INPUT_CLASS}
          />
        </label>
        <label className="block text-sm font-semibold text-neutral-900">
          Senha
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
            className={INPUT_CLASS}
          />
        </label>
        {secondFactor !== null && (
          <SecondFactorField
            value={secondFactor}
            onChange={setSecondFactor}
            disabled={isSubmitting}
          />
        )}
        <div className="flex justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onLeave}
            className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            Sair da Conta
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-10 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {isSubmitting ? "Entrando..." : "Entrar"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
