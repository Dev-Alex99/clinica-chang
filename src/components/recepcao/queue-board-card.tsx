"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { AlertTriangleIcon, ClockIcon, UserXIcon, XCircleIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { TriageRowButton } from "./reception-triage";
import type { ReceptionTriage } from "./reception-triage";
import { WAIT_TONE_CLASS, waitTone } from "./queue-board-styles";
import {
  calculateElapsedMinutes,
  formatElapsedMinutesPtBr,
  formatTimeBahia,
  PRIORITY_BADGE_STYLES,
  PRIORITY_LABELS,
} from "./types";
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

function WaitBadge({ minutes }: { readonly minutes: number }) {
  const tone = waitTone(minutes);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums ${WAIT_TONE_CLASS[tone]}`}
    >
      {tone === "long" ? <AlertTriangleIcon size="sm" /> : <ClockIcon size="sm" />}
      {formatElapsedMinutesPtBr(minutes)}
      {tone === "long" ? <span className="sr-only"> (espera longa)</span> : null}
    </span>
  );
}

function timeline(encounter: EncounterQueueItemDto): string {
  const arrival = `Chegada ${formatTimeBahia(encounter.checkedInAt)}`;
  if (encounter.startedAt !== null) {
    return `${arrival} · início ${formatTimeBahia(encounter.startedAt)}`;
  }
  if (encounter.calledAt !== null) {
    return `${arrival} · chamado ${formatTimeBahia(encounter.calledAt)}`;
  }
  return arrival;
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
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center rounded-md bg-primary-600 px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-white">
              {encounter.queueNumber}
            </span>
            <h3 className="min-w-0 truncate text-sm font-semibold text-neutral-900">{patient}</h3>
          </div>
          <WaitBadge minutes={elapsedMinutes} />
        </div>

        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-600">
          <StatusBadge kind="encounter" status={encounter.status} />
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${PRIORITY_BADGE_STYLES[encounter.priorityLevel]}`}
          >
            {PRIORITY_LABELS[encounter.priorityLevel]}
          </span>
          <span className="min-w-0 truncate font-medium text-neutral-800">
            {encounter.professionalName}
          </span>
          <span className="text-neutral-400" aria-hidden="true">
            ·
          </span>
          <span className="min-w-0 truncate font-medium text-primary-700">
            {encounter.roomName}
          </span>
        </div>
        <p className="mt-1 text-xs tabular-nums text-neutral-600">{timeline(encounter)}</p>
        <div className="mt-1.5 min-w-0">
          <QueueVisitFacts {...encounter} />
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
