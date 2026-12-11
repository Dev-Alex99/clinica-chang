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
}

const CONFIRM_TONE_CLASS = {
  danger: "bg-red-700 hover:bg-red-800",
  primary: "bg-[#1E7A84] hover:bg-[#176169]",
} as const;

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  tone = "danger",
}: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onCancel}
      className="max-w-md rounded-2xl border-[#C3E7EC] p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-[#263547]">
        {title}
      </h2>
      <p className="mt-2 text-sm text-[#263547]/85">{message}</p>
      <div className="mt-5 flex justify-end gap-2.5">
        <button
          type="button"
          data-autofocus
          onClick={onCancel}
          className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#263547] hover:bg-slate-50"
        >
          Cancelar
        </button>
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
