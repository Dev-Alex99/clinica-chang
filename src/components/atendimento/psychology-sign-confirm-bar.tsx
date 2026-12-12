"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";

export interface PsychologySignConfirmDialogProps {
  /** Saving or signing: the dialog cannot be closed and its buttons wait. */
  readonly isBusy: boolean;
  /**
   * Opened from "Assinar e finalizar…": the main action also finishes the encounter and
   * "Só assinar" is offered beside it. Otherwise the dialog only signs.
   */
  readonly offerFinish: boolean;
  readonly onCancel: () => void;
  /** `finish`: finish the encounter right after the signature succeeds. */
  readonly onConfirm: (finish: boolean) => void;
}

/**
 * Confirmation before a psychology record is signed for good (one main action, spec 05 D5).
 * Like the medical close dialog (QA F05), it opens on "Cancelar": an Enter never signs by
 * accident, and Esc or Cancelar gives the focus back to the trigger.
 */
export function PsychologySignConfirmDialog({
  isBusy,
  offerFinish,
  onCancel,
  onConfirm,
}: PsychologySignConfirmDialogProps) {
  const [chosen, setChosen] = useState<"sign" | "finish" | null>(null);
  const confirm = (finish: boolean): void => {
    setChosen(finish ? "finish" : "sign");
    onConfirm(finish);
  };
  return (
    <DialogFrame
      title="Assinar o registro da sessão?"
      onClose={onCancel}
      busy={isBusy}
      size="sm"
      actions={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={isBusy} data-autofocus>
            Cancelar
          </Button>
          {offerFinish ? (
            <>
              <Button
                variant="secondary"
                onClick={() => confirm(false)}
                disabled={isBusy}
                loading={isBusy && chosen === "sign"}
              >
                Só assinar
              </Button>
              <Button
                variant="primary"
                onClick={() => confirm(true)}
                disabled={isBusy}
                loading={isBusy && chosen === "finish"}
              >
                Assinar e finalizar
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              onClick={() => confirm(false)}
              disabled={isBusy}
              loading={isBusy && chosen === "sign"}
            >
              Assinar registro
            </Button>
          )}
        </>
      }
    >
      <p className="text-sm text-neutral-700">
        Após assinado, o registro torna-se definitivo; complementações futuras poderão ser incluídas
        como adendo sigiloso.
      </p>
    </DialogFrame>
  );
}
