"use client";

import type { EncounterStatus } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";

/**
 * The size of the header's secondary actions ("Agendar retorno", "Encaminhar"): 36 px, 44 px on
 * touch screens, the type of a `sm` Button. Their colours are set by each action.
 */
export const HEADER_ACTION_CLASS =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-60 pointer-coarse:min-h-11";

interface EncounterActionsProps {
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  /** The draft is loaded and editable: it can be saved and signed. */
  readonly canEditDraft: boolean;
  readonly isSaving: boolean;
  readonly isSigning: boolean;
  readonly isTransitioning: boolean;
  readonly onSave: () => void;
  /** Opens the signature confirmation (sign only), outside an encounter in progress. */
  readonly onSign: () => void;
  /** Opens the close dialog, which offers calling the next patient and signing only. */
  readonly onClose: () => void;
  readonly onStart: () => void;
  /** Finishes an encounter whose prontuário is already signed. */
  readonly onFinish: () => void;
}

/**
 * The encounter's lifecycle actions in the header, with one primary action (spec 05, D5): in an
 * encounter in progress "Assinar e finalizar…"; before it starts "Iniciar atendimento"; once
 * signed "Finalizar atendimento". "Salvar rascunho" stays secondary beside the autosave status.
 */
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
  const isInProgress = encounterStatus === "IN_PROGRESS";
  const canStart = encounterStatus === "WAITING" || encounterStatus === "CALLED";
  return (
    <>
      {canEditDraft && (
        <Button
          size="sm"
          variant="ghost"
          disabled={isBusy}
          aria-keyshortcuts="Control+S"
          title="Ctrl+S"
          onClick={onSave}
        >
          Salvar rascunho
        </Button>
      )}
      {canEditDraft && !isInProgress && (
        <Button
          size="sm"
          variant={canStart ? "secondary" : "primary"}
          disabled={isBusy}
          onClick={onSign}
        >
          Assinar prontuário
        </Button>
      )}
      {canStart && (
        <Button size="sm" variant="primary" loading={isTransitioning} onClick={onStart}>
          Iniciar atendimento
        </Button>
      )}
      {isInProgress && isSigned && (
        <Button size="sm" variant="primary" loading={isTransitioning} onClick={onFinish}>
          Finalizar atendimento
        </Button>
      )}
      {isInProgress && !isSigned && (
        <Button
          size="sm"
          variant="primary"
          disabled={isTransitioning || !canEditDraft || isBusy}
          aria-keyshortcuts="Control+Shift+Enter"
          title="Ctrl+Shift+Enter"
          onClick={onClose}
        >
          Assinar e finalizar…
        </Button>
      )}
    </>
  );
}
