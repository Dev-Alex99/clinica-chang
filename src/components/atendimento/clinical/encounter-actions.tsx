"use client";

import type { EncounterStatus } from "@/db/schema/enums";

/** Primary header actions measure at least 44 px from `lg` (tablet) up. */
export const HEADER_ACTION_CLASS =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 lg:min-h-11";

interface EncounterActionsProps {
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  /** The draft is loaded and editable: it can be saved and signed. */
  readonly canEditDraft: boolean;
  readonly isSaving: boolean;
  readonly isSigning: boolean;
  readonly isTransitioning: boolean;
  readonly onSave: () => void;
  /** Opens the signature confirmation (sign only). */
  readonly onSign: () => void;
  /** Opens the close confirmation: sign and finish, and with `callNext` call the next patient. */
  readonly onClose: (callNext: boolean) => void;
  readonly onStart: () => void;
  /** Finishes an encounter whose prontuário is already signed. */
  readonly onFinish: () => void;
}

/** Save, sign, start and finish: the encounter's lifecycle actions in the header. */
export function EncounterActions({
  encounterStatus,
  isSigned,
  canEditDraft,
  isSaving,
  isSigning,
  isTransitioning,
  onSave,
  onSign,
  onClose,
  onStart,
  onFinish,
}: EncounterActionsProps) {
  const isBusy = isSaving || isSigning;
  return (
    <>
      {canEditDraft && (
        <>
          <button
            type="button"
            disabled={isBusy}
            onClick={onSave}
            className={`${HEADER_ACTION_CLASS} border border-primary-600 bg-white text-neutral-900 hover:bg-primary-50`}
          >
            {isSaving ? "Salvando..." : "Salvar Rascunho"}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onSign}
            className={`${HEADER_ACTION_CLASS} bg-primary-600 text-white shadow-2xs hover:bg-primary-700`}
          >
            Assinar Prontuário
          </button>
        </>
      )}

      {(encounterStatus === "WAITING" || encounterStatus === "CALLED") && (
        <button
          type="button"
          disabled={isTransitioning}
          onClick={onStart}
          className={`${HEADER_ACTION_CLASS} border border-primary-600 bg-primary-50 text-primary-700 hover:bg-primary-200/40`}
        >
          {isTransitioning ? "Atualizando..." : "Iniciar Atendimento"}
        </button>
      )}

      {encounterStatus === "IN_PROGRESS" && isSigned && (
        <button
          type="button"
          disabled={isTransitioning}
          onClick={onFinish}
          className={`${HEADER_ACTION_CLASS} bg-primary-600 text-white shadow-2xs hover:bg-primary-700`}
        >
          {isTransitioning ? "Finalizando..." : "Finalizar Atendimento"}
        </button>
      )}

      {encounterStatus === "IN_PROGRESS" && !isSigned && (
        <>
          <button
            type="button"
            disabled={isTransitioning || !canEditDraft || isBusy}
            onClick={() => {
              onClose(false);
            }}
            className={`${HEADER_ACTION_CLASS} border border-primary-600 bg-white text-neutral-900 hover:bg-primary-50`}
          >
            Assinar e finalizar
          </button>
          <button
            type="button"
            disabled={isTransitioning || !canEditDraft || isBusy}
            aria-keyshortcuts="Control+Shift+Enter"
            title="Ctrl+Shift+Enter"
            onClick={() => {
              onClose(true);
            }}
            className={`${HEADER_ACTION_CLASS} bg-primary-600 text-white shadow-2xs hover:bg-primary-700`}
          >
            Assinar, finalizar e chamar próximo
          </button>
        </>
      )}
    </>
  );
}
