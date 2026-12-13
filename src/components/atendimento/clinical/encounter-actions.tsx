"use client";

import type { EncounterStatus } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";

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
          // Not `disabled`: a disabled button drops the focus of the doctor who pressed it.
          aria-disabled={isBusy || undefined}
          aria-keyshortcuts="Control+S"
          title="Ctrl+S"
          onClick={() => {
            if (!isBusy) onSave();
          }}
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
