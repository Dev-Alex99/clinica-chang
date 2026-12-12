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
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { LogOutIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [secondFactor, setSecondFactor] = useState<SecondFactorValue | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (email.trim().length === 0 || password.length === 0) {
      setErrorMessage("Informe seu e-mail e sua senha.");
      return;
    }
    if (secondFactor !== null && !isSecondFactorComplete(secondFactor)) {
      setErrorMessage("Informe o código de verificação completo.");
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    const result = await signInAgain(
      email.trim(),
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

  // No DialogFrame: this dialog cannot be dismissed (only "Sair da conta" leaves it), so it has
  // no "×"; it keeps the frame's header, body and footer rhythm.
  return (
    <ModalDialog
      labelledBy={titleId}
      busy
      onClose={() => {}}
      className="max-w-md rounded-lg border-neutral-200 p-0"
    >
      <form
        method="post"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <header className="border-b border-neutral-200 px-5 py-4">
          <h2 id={titleId} className="text-lg font-semibold text-neutral-900">
            Sua sessão expirou
          </h2>
          <p className="mt-1 text-sm text-neutral-600">
            Entre novamente para continuar. O que foi digitado nesta tela está preservado; depois,
            repita a última ação.
          </p>
        </header>
        <div className="flex flex-col gap-4 px-5 py-4">
          {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}
          <Field label="E-mail">
            {(control) => (
              <input
                {...control}
                data-autofocus
                name="email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
              />
            )}
          </Field>
          <Field label="Senha">
            {(control) => (
              <input
                {...control}
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
            )}
          </Field>
          {secondFactor !== null && (
            <SecondFactorField
              value={secondFactor}
              onChange={setSecondFactor}
              disabled={isSubmitting}
            />
          )}
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-200 px-5 py-3">
          <Button icon={<LogOutIcon />} onClick={onLeave}>
            Sair da conta
          </Button>
          <Button type="submit" variant="primary" loading={isSubmitting}>
            Entrar
          </Button>
        </footer>
      </form>
    </ModalDialog>
  );
}
