export interface PsychologySignConfirmBarProps {
  readonly isBusy: boolean;
  readonly isSigning: boolean;
  /** The psychologist chose "Assinar e finalizar": the encounter is finished right after signing. */
  readonly finishAfterSign: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** Inline confirmation, inside the sticky bar, before a psychology record is signed for good. */
export function PsychologySignConfirmBar({
  isBusy,
  isSigning,
  finishAfterSign,
  onCancel,
  onConfirm,
}: PsychologySignConfirmBarProps) {
  return (
    <div className="flex flex-col gap-2 border-t border-warning-200 bg-warning-50 px-4 py-2.5 text-xs text-warning-950 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <span className="font-bold">Confirmar assinatura permanente?</span>{" "}
        <span>
          Após assinado, o registro torna-se definitivo; complementações futuras poderão ser
          incluídas como adendo sigiloso.
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={isBusy}
          className="inline-flex min-h-8 items-center rounded-lg bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isSigning
            ? "Assinando..."
            : finishAfterSign
              ? "Assinar e finalizar"
              : "Confirmar e Assinar"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSigning}
          className="inline-flex min-h-8 items-center rounded-lg border border-warning-300 bg-white px-3 py-1 text-xs font-semibold text-warning-950 hover:bg-warning-100"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
