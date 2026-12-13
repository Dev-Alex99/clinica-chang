"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button, ButtonLink } from "@/components/ui/button";
import { DocumentIcon, LockIcon, RotateCcwIcon, UserXIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { OPEN_RECORD_ATTRIBUTE, START_ENCOUNTER_ATTRIBUTE } from "../called-encounter-focus";
import type { EncounterQueueItemDto, EncounterStatus } from "../doctor-queue-schemas";
import {
  computeElapsedMinutes,
  formatBahiaTime,
  formatWaitDuration,
  PriorityBadge,
} from "./queue-presentation";

export interface ActiveEncounterCardProps {
  readonly encounter: EncounterQueueItemDto;
  readonly nowMs: number;
  readonly isBusy: boolean;
  readonly recordHref: string;
  /** "Abrir prontuário clínico" or, for a psychologist, "Abrir prontuário psicológico". */
  readonly openRecordLabel: string;
  readonly isPsychologist: boolean;
  readonly isPsychologistOnly: boolean;
  readonly onTransition: (encounter: EncounterQueueItemDto, targetStatus: EncounterStatus) => void;
}

/**
 * A patient called or in consultation, with the one next step of that state as the visible
 * action ("Iniciar atendimento", then "Abrir prontuário"); going back to the queue and the
 * no-show wait in "Mais ações", the no-show behind a confirmation.
 */
export function ActiveEncounterCard({
  encounter,
  nowMs,
  isBusy,
  recordHref,
  openRecordLabel,
  isPsychologist,
  isPsychologistOnly,
  onTransition,
}: ActiveEncounterCardProps) {
  const [confirmingNoShow, setConfirmingNoShow] = useState(false);
  const isInProgress = encounter.status === "IN_PROGRESS";
  const name = encounter.patientDisplayName;
  const referenceTime = isInProgress
    ? (encounter.startedAt ?? encounter.calledAt ?? encounter.checkedInAt)
    : (encounter.calledAt ?? encounter.checkedInAt);
  const elapsedMinutes = computeElapsedMinutes(referenceTime, nowMs);

  return (
    <article aria-label={name} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge kind="encounter" status={encounter.status} />
        <span className="font-mono text-xs font-semibold tabular-nums text-primary-700">
          {encounter.queueNumber}
        </span>
        {/* At most two pills (09/03): a normal priority is the default and says nothing. */}
        {encounter.priorityLevel !== "NORMAL" && (
          <PriorityBadge priority={encounter.priorityLevel} />
        )}
        <span className="ml-auto text-xs tabular-nums text-neutral-600">
          {isInProgress
            ? `Em consulta ${formatWaitDuration(elapsedMinutes)}`
            : `Chamado ${formatWaitDuration(elapsedMinutes)}`}
        </span>
      </div>

      <div className="min-w-0">
        <h3 className="text-base font-semibold break-words text-neutral-900">{name}</h3>
        <p className="mt-0.5 text-sm text-neutral-600">
          {encounter.specialtyName} •{" "}
          <strong className="font-medium text-neutral-800">{encounter.roomName}</strong> • Check-in{" "}
          {formatBahiaTime(encounter.checkedInAt)}
        </p>
        <QueueVisitFacts {...encounter} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {encounter.status === "CALLED" ? (
          <>
            <Button
              variant="primary"
              loading={isBusy}
              {...{ [START_ENCOUNTER_ATTRIBUTE]: encounter.id }}
              onClick={() => onTransition(encounter, "IN_PROGRESS")}
              aria-label={`Iniciar atendimento de ${name}`}
            >
              Iniciar atendimento
            </Button>
            <ButtonLink href={recordHref}>
              Ver prontuário <span className="sr-only">de {name}</span>
            </ButtonLink>
            <ActionMenu
              label={`Mais ações para ${name}`}
              items={[
                {
                  label: "Voltar para a fila",
                  icon: <RotateCcwIcon size="sm" />,
                  disabled: isBusy,
                  onSelect: () => onTransition(encounter, "WAITING"),
                },
                {
                  label: "Registrar falta",
                  icon: <UserXIcon size="sm" />,
                  danger: true,
                  disabled: isBusy,
                  onSelect: () => setConfirmingNoShow(true),
                },
              ]}
            />
          </>
        ) : (
          <>
            <span className="contents" {...{ [OPEN_RECORD_ATTRIBUTE]: encounter.id }}>
              <ButtonLink
                href={recordHref}
                variant="primary"
                icon={isPsychologistOnly ? <LockIcon size="sm" /> : <DocumentIcon size="sm" />}
              >
                {openRecordLabel} <span className="sr-only">de {name}</span>
              </ButtonLink>
            </span>
            <Button
              loading={isBusy}
              onClick={() => onTransition(encounter, "FINISHED")}
              aria-label={`Finalizar atendimento de ${name}`}
            >
              Finalizar
            </Button>
          </>
        )}
      </div>

      {isInProgress && isPsychologist && (
        <p className="flex items-center gap-2 rounded-lg border border-accent-200 bg-accent-50 px-3 py-2 text-xs font-medium text-accent-900">
          <LockIcon size="sm" />
          Prontuário psicológico sigiloso — acesso restrito (CFP/CRP)
        </p>
      )}

      {confirmingNoShow && (
        <ConfirmDialog
          title={`Registrar falta de ${name}?`}
          message="O atendimento sai da fila de hoje como falta."
          confirmLabel="Registrar falta"
          onConfirm={() => {
            setConfirmingNoShow(false);
            onTransition(encounter, "NO_SHOW");
          }}
          onCancel={() => setConfirmingNoShow(false)}
        />
      )}
    </article>
  );
}
