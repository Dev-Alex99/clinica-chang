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
  /** Opens the signature confirmation; `finishAfterSign` finishes the encounter once signed. */
  readonly onSign: (finishAfterSign: boolean) => void;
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
            className={`${HEADER_ACTION_CLASS} border border-[#263547] bg-white text-[#263547] hover:bg-[#E6F6F8]`}
          >
            {isSaving ? "Salvando..." : "Salvar Rascunho"}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              onSign(false);
            }}
            className={`${HEADER_ACTION_CLASS} bg-[#1E7A84] text-white shadow-2xs hover:bg-[#17626A]`}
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
          className={`${HEADER_ACTION_CLASS} border border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84] hover:bg-[#9ED8DF]/40`}
        >
          {isTransitioning ? "Atualizando..." : "Iniciar Atendimento"}
        </button>
      )}

      {encounterStatus === "IN_PROGRESS" && (
        <button
          type="button"
          disabled={isTransitioning || (!isSigned && (!canEditDraft || isBusy))}
          onClick={() => {
            if (isSigned) {
              onFinish();
              return;
            }
            onSign(true);
          }}
          className={`${HEADER_ACTION_CLASS} bg-[#263547] text-white shadow-2xs hover:bg-[#1B2735]`}
        >
          {isTransitioning
            ? "Finalizando..."
            : isSigned
              ? "Finalizar Atendimento"
              : "Assinar e finalizar"}
        </button>
      )}
    </>
  );
}
