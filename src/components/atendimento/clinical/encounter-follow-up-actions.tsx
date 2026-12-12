"use client";

import { proposedFollowUpDays } from "./close-encounter-dialog";
import type { DraftStore } from "./draft-store";
import { ReferralPopover, ScheduleReturnButton } from "./referral-popover";
import { draftFollowUpDays } from "./soap-draft";
import type { EncounterWorkspaceData } from "./types";

interface EncounterFollowUpActionsProps {
  readonly encounter: EncounterWorkspaceData;
  readonly store: DraftStore;
  /** Opens the quick-schedule dialog `days` ahead in `specialtyId`. */
  readonly onScheduleReturn: (days: number | null, specialtyId: string) => void;
  /** The pt-BR confirmation once reception was notified of a referral. */
  readonly onReferralSent: (message: string) => void;
}

/**
 * The header's secondary group (spec 05, D5): "Agendar retorno", proposed with the prontuário's
 * own return or the specialty's, and "Encaminhar".
 */
export function EncounterFollowUpActions({
  encounter,
  store,
  onScheduleReturn,
  onReferralSent,
}: EncounterFollowUpActionsProps) {
  const { specialty } = encounter;
  return (
    <div role="group" aria-label="Retorno e encaminhamento" className="flex flex-wrap gap-2">
      <ScheduleReturnButton
        onClick={() => {
          const days = draftFollowUpDays(store.getSnapshot());
          onScheduleReturn(proposedFollowUpDays(days, specialty.defaultFollowUpDays), specialty.id);
        }}
      />
      <ReferralPopover
        patientId={encounter.patient.id}
        encounterId={encounter.id}
        specialtyId={specialty.id}
        onScheduleReturn={onScheduleReturn}
        onSent={onReferralSent}
      />
    </div>
  );
}
