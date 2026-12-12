"use client";

import { useId } from "react";
import { NativeModal } from "@/components/shared/native-modal";
import { Button } from "./button";

export interface ConfirmDialogProps {
  /** A question in sentence case: it names the dialog. */
  readonly title: string;
  readonly message?: string | undefined;
  readonly confirmLabel: string;
  /** The safe choice, focused first; Escape chooses it too. */
  readonly cancelLabel?: string | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** `danger` (default) for destructive actions; `primary` for a confirmation that loses nothing. */
  readonly tone?: "danger" | "primary" | undefined;
  /** An alternative to the confirmation, e.g. "Acrescentar ao final" beside "Substituir". */
  readonly secondaryAction?: { readonly label: string; readonly onSelect: () => void } | undefined;
}

/**
 * The app's confirmation, in place of the browser's `confirm()`: a small modal that starts on
 * the safe choice, cancels on Escape and gives the focus back to the control that asked. To ask
 * from an event handler and await the answer, use `useConfirm()`.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancelar",
  onConfirm,
  onCancel,
  tone = "danger",
  secondaryAction,
}: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <NativeModal
      labelledBy={titleId}
      onRequestClose={onCancel}
      className="max-w-md rounded-lg border-neutral-200 p-5"
    >
      <h2 id={titleId} className="text-lg font-semibold text-neutral-900">
        {title}
      </h2>
      {message === undefined ? null : <p className="mt-2 text-sm text-neutral-700">{message}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button data-autofocus onClick={onCancel}>
          {cancelLabel}
        </Button>
        {secondaryAction !== undefined && (
          <Button onClick={secondaryAction.onSelect}>{secondaryAction.label}</Button>
        )}
        <Button variant={tone} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </NativeModal>
  );
}
