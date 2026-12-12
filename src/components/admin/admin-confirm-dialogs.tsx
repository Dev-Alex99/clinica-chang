"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { InlineAlert } from "@/components/ui/inline-alert";
import { adminRequest } from "./admin-request";

const anyBody = z.unknown();

export interface ConfirmActionDialogProps {
  /** A question naming the action and its object ("Desativar Maria Souza?"). */
  readonly title: string;
  /** What happens, and how to undo it when it can be undone. */
  readonly children: ReactNode;
  /** Repeats the action ("Desativar"), never "OK" or "Sim". */
  readonly confirmLabel: string;
  readonly danger?: boolean;
  /** Runs the action; resolves with an error message, or null when it worked. */
  readonly onConfirm: () => Promise<string | null>;
  readonly onClose: () => void;
}

/** Asks before a reversible but disruptive action; the focus starts on "Cancelar". */
export function ConfirmActionDialog({
  title,
  children,
  confirmLabel,
  danger = false,
  onConfirm,
  onClose,
}: ConfirmActionDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    const failure = await onConfirm();
    setBusy(false);
    if (failure === null) onClose();
    else setError(failure);
  }

  return (
    <DialogFrame
      title={title}
      onClose={onClose}
      busy={busy}
      dismissOnBackdrop
      size="sm"
      actions={
        <>
          <Button data-autofocus disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={() => {
              void confirm();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-neutral-700">
        {children}
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
      </div>
    </DialogFrame>
  );
}

export interface DeleteRecordDialogProps {
  /** "Excluir consultório". */
  readonly title: string;
  readonly children: ReactNode;
  /** The record's admin endpoint: DELETE removes it, PATCH `{ isActive: false }` deactivates it. */
  readonly url: string;
  readonly failureMessage: string;
  /** Shown when the server refuses (409) because the record has history. */
  readonly inUseMessage: string;
  /** The way out when the record has history; null when it is already inactive. */
  readonly deactivateLabel: string | null;
  readonly onDeleted: () => void;
  readonly onDeactivated: () => void;
  readonly onClose: () => void;
}

/**
 * Permanent deletion, confirmed. A record with history cannot be deleted (409): the dialog
 * says so and offers to deactivate it instead, which keeps the history and revokes the use.
 */
export function DeleteRecordDialog(props: DeleteRecordDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ readonly message: string; readonly inUse: boolean } | null>(
    null,
  );
  const inUse = error?.inUse === true;

  async function remove(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await adminRequest(props.url, anyBody, props.failureMessage, {
      method: "DELETE",
    });
    setBusy(false);
    if (result.ok) {
      props.onDeleted();
      return;
    }
    setError(
      result.status === 409
        ? { message: props.inUseMessage, inUse: true }
        : { message: result.message, inUse: false },
    );
  }

  async function deactivate(): Promise<void> {
    if (busy) return;
    setBusy(true);
    const result = await adminRequest(props.url, anyBody, "Não foi possível inativar o registro.", {
      method: "PATCH",
      body: { isActive: false },
    });
    setBusy(false);
    if (result.ok) props.onDeactivated();
    else setError({ message: result.message, inUse: false });
  }

  return (
    <DialogFrame
      title={props.title}
      onClose={props.onClose}
      busy={busy}
      dismissOnBackdrop
      size="sm"
      actions={
        <>
          <Button data-autofocus disabled={busy} onClick={props.onClose}>
            {inUse ? "Fechar" : "Cancelar"}
          </Button>
          {inUse ? (
            props.deactivateLabel === null ? null : (
              <Button
                variant="primary"
                loading={busy}
                onClick={() => {
                  void deactivate();
                }}
              >
                {props.deactivateLabel}
              </Button>
            )
          ) : (
            <Button
              variant="danger"
              loading={busy}
              onClick={() => {
                void remove();
              }}
            >
              Excluir permanentemente
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-neutral-700">
        <div>{props.children} Esta ação não pode ser desfeita.</div>
        {error === null ? null : (
          <InlineAlert
            tone={error.inUse ? "warning" : "error"}
            title={error.inUse ? "Há histórico vinculado" : undefined}
          >
            {error.message}
          </InlineAlert>
        )}
      </div>
    </DialogFrame>
  );
}
