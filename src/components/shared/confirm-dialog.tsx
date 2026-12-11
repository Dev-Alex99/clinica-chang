"use client";

import { useId } from "react";
import { ModalDialog } from "./modal-dialog";

export interface ConfirmDialogProps {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** `danger` (default) for destructive actions; `primary` for a confirmation that loses nothing. */
  readonly tone?: "danger" | "primary";
  /** An alternative to the confirmation, e.g. "Acrescentar ao final" beside "Substituir". */
  readonly secondaryAction?: { readonly label: string; readonly onSelect: () => void } | undefined;
}

const CONFIRM_TONE_CLASS = {
  danger: "bg-danger-700 hover:bg-danger-800",
  primary: "bg-primary-600 hover:bg-primary-700",
} as const;

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  tone = "danger",
  secondaryAction,
}: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onCancel}
      className="max-w-md rounded-2xl border-neutral-200 p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-neutral-900">
        {title}
      </h2>
      <p className="mt-2 text-sm text-neutral-900/85">{message}</p>
      <div className="mt-5 flex justify-end gap-2.5">
        <button
          type="button"
          data-autofocus
          onClick={onCancel}
          className="min-h-10 rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
        >
          Cancelar
        </button>
        {secondaryAction !== undefined && (
          <button
            type="button"
            onClick={secondaryAction.onSelect}
            className="min-h-10 rounded-xl border border-primary-600 bg-white px-4 py-2 text-sm font-semibold text-primary-700 hover:bg-primary-50"
          >
            {secondaryAction.label}
          </button>
        )}
        <button
          type="button"
          onClick={onConfirm}
          className={`min-h-10 rounded-xl px-4 py-2 text-sm font-semibold text-white ${CONFIRM_TONE_CLASS[tone]}`}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalDialog>
  );
}
