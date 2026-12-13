"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { QueueCardHeading } from "@/components/shared/queue-card-heading";
import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { UserXIcon, XCircleIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { TriageRowButton } from "./reception-triage";
import type { ReceptionTriage } from "./reception-triage";
import { calculateElapsedMinutes, formatTimeBahia } from "./types";
import type { EncounterQueueItemDto } from "./types";

export type QueueRemoval = Extract<EncounterStatus, "NO_SHOW" | "CANCELLED">;

interface RemovalCopy {
  readonly menuLabel: string;
  readonly title: (patient: string) => string;
  readonly description: string;
}

const REMOVAL_COPY: Readonly<Record<QueueRemoval, RemovalCopy>> = {
  NO_SHOW: {
    menuLabel: "Marcar falta",
    title: (patient) => `Marcar falta de ${patient}?`,
    description: "O paciente sai da fila e o atendimento fica registrado como falta.",
  },
  CANCELLED: {
    menuLabel: "Cancelar atendimento",
    title: (patient) => `Cancelar o atendimento de ${patient}?`,
    description: "O paciente sai da fila e o atendimento fica registrado como cancelado.",
  },
};

export interface QueueEncounterCardProps {
  readonly encounter: EncounterQueueItemDto;
  readonly nowMs: number;
  /** A request for this encounter is in flight. */
  readonly busy: boolean;
  readonly triage: Pick<ReceptionTriage, "offers" | "open" | "rowKeyDown">;
  /** "Encaminhar": opens the reassign form. */
  readonly onForward: () => void;
  /** Runs after the user confirms "Marcar falta" or "Cancelar atendimento". */
  readonly onTransition: (status: QueueRemoval) => void;
  /** The open reassign form; while it shows, the card's actions hide. */
  readonly reassignForm?: ReactNode;
  /** The released documents of a patient in the consult. */
  readonly documents?: ReactNode;
}

/** "Chegada 09:15", then "chamado 09:31" or "início 09:40" once that happened. */
function timeline(encounter: EncounterQueueItemDto): readonly string[] {
  const arrival = `Chegada ${formatTimeBahia(encounter.checkedInAt)}`;
  if (encounter.startedAt !== null) {
    return [arrival, `início ${formatTimeBahia(encounter.startedAt)}`];
  }
  if (encounter.calledAt !== null) {
    return [arrival, `chamado ${formatTimeBahia(encounter.calledAt)}`];
  }
  return [arrival];
}

/**
 * A patient in the waiting room (spec 05, ticket 03): one primary action ("Encaminhar"),
 * "Triagem" beside it when the clinic allows it, and "Marcar falta" / "Cancelar atendimento" in
 * the card's menu, each behind a confirmation. `Alt+T` on the focused card opens the triage.
 */
export function QueueEncounterCard({
  encounter,
  nowMs,
  busy,
  triage,
  onForward,
  onTransition,
  reassignForm,
  documents,
}: QueueEncounterCardProps) {
  const [pendingRemoval, setPendingRemoval] = useState<QueueRemoval | null>(null);
  const elapsedMinutes = calculateElapsedMinutes(encounter.checkedInAt, nowMs);
  const canModify = encounter.status === "WAITING" || encounter.status === "CALLED";
  const patient = encounter.patientDisplayName;

  return (
    <>
      <article
        tabIndex={0}
        data-focus-return={`encounter-${encounter.id}`}
        aria-label={`${encounter.queueNumber} ${patient}`}
        data-queue-card={encounter.id}
        onKeyDown={triage.rowKeyDown(encounter)}
        className="min-w-0 rounded-lg border border-neutral-200 bg-white p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
      >
        <QueueCardHeading
          queueNumber={encounter.queueNumber}
          patientName={patient}
          nameAs="h3"
          waitMinutes={elapsedMinutes}
          badge={<StatusBadge kind="encounter" status={encounter.status} />}
          priority={encounter.priorityLevel}
          destination={[encounter.professionalName, encounter.roomName]}
        />
        <div className="mt-1 min-w-0">
          <QueueVisitFacts lead={timeline(encounter)} {...encounter} />
        </div>

        {canModify && reassignForm === undefined && (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 pt-2.5">
            {triage.offers(encounter) && (
              <TriageRowButton
                encounter={encounter}
                disabled={busy}
                onOpen={() => triage.open(encounter)}
              />
            )}
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={onForward}
              data-reassign-opener
            >
              Encaminhar
            </Button>
            <ActionMenu
              label={`Mais ações para ${patient}`}
              items={[
                {
                  label: REMOVAL_COPY.NO_SHOW.menuLabel,
                  icon: <UserXIcon size="sm" />,
                  disabled: busy,
                  onSelect: () => setPendingRemoval("NO_SHOW"),
                },
                {
                  label: REMOVAL_COPY.CANCELLED.menuLabel,
                  icon: <XCircleIcon size="sm" />,
                  danger: true,
                  disabled: busy,
                  onSelect: () => setPendingRemoval("CANCELLED"),
                },
              ]}
            />
          </div>
        )}
        {reassignForm}
        {documents}
      </article>

      {pendingRemoval !== null && (
        <DialogFrame
          size="sm"
          title={REMOVAL_COPY[pendingRemoval].title(patient)}
          description={REMOVAL_COPY[pendingRemoval].description}
          onClose={() => setPendingRemoval(null)}
          actions={
            <>
              <Button data-autofocus onClick={() => setPendingRemoval(null)}>
                Voltar
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const status = pendingRemoval;
                  setPendingRemoval(null);
                  onTransition(status);
                }}
              >
                {REMOVAL_COPY[pendingRemoval].menuLabel}
              </Button>
            </>
          }
        >
          <p className="text-sm text-neutral-700">
            {encounter.queueNumber} · {encounter.professionalName} · {encounter.roomName}
          </p>
        </DialogFrame>
      )}
    </>
  );
}
