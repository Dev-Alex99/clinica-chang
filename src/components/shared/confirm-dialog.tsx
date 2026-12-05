"use client";

import { useId } from "react";
import { ModalDialog } from "./modal-dialog";

export interface ConfirmDialogProps {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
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
          className="min-h-10 rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
        >
          {confirmLabel}
        </button>
      </div>
    </ModalDialog>
  );
}
