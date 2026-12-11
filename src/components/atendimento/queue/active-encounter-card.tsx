import Link from "next/link";
import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { OPEN_RECORD_ATTRIBUTE, START_ENCOUNTER_ATTRIBUTE } from "../called-encounter-focus";
import type { EncounterQueueItemDto, EncounterStatus } from "../doctor-queue-schemas";
import {
  computeElapsedMinutes,
  formatBahiaTime,
  formatWaitDuration,
  LockIcon,
  PriorityBadge,
} from "./queue-presentation";

export interface ActiveEncounterCardProps {
  readonly encounter: EncounterQueueItemDto;
  readonly nowMs: number;
  readonly isBusy: boolean;
  readonly recordHref: string;
  readonly openRecordLabel: string;
  readonly isPsychologist: boolean;
  readonly isPsychologistOnly: boolean;
  readonly onTransition: (encounter: EncounterQueueItemDto, targetStatus: EncounterStatus) => void;
}

/** A patient called or in consultation, with the actions of that step, each named for the patient. */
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
  const isInProgress = encounter.status === "IN_PROGRESS";
  const name = encounter.patientDisplayName;
  const referenceTime = isInProgress
    ? (encounter.startedAt ?? encounter.calledAt ?? encounter.checkedInAt)
    : (encounter.calledAt ?? encounter.checkedInAt);
  const elapsedMinutes = computeElapsedMinutes(referenceTime, nowMs);

  return (
    <article
      aria-label={name}
      className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
        isInProgress
          ? "border-primary-300 ring-1 ring-neutral-100"
          : "border-warning-300 ring-1 ring-warning-100"
      }`}
    >
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isInProgress
                  ? "bg-primary-600 text-white"
                  : "bg-warning-100 text-warning-900 ring-1 ring-inset ring-warning-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isInProgress ? "bg-primary-200" : "bg-warning-600"}`}
                aria-hidden="true"
              />
              {isInProgress ? "Em Atendimento" : "Chamado"}
            </span>

            <span className="rounded-md bg-primary-50 px-2 py-0.5 font-mono text-xs font-semibold text-neutral-900">
              {encounter.queueNumber}
            </span>

            <PriorityBadge priority={encounter.priorityLevel} />
          </div>

          <span className="text-[11px] font-medium tabular-nums text-neutral-500">
            {isInProgress
              ? `Em consulta ${formatWaitDuration(elapsedMinutes)}`
              : `Chamado ${formatWaitDuration(elapsedMinutes)}`}
          </span>
        </div>

        <div>
          <h3 className="text-base font-bold text-neutral-900">{name}</h3>
          <p className="mt-0.5 text-xs text-neutral-600">
            <strong className="font-medium text-neutral-800">{encounter.specialtyName}</strong> •{" "}
            <strong className="font-medium text-primary-700">{encounter.roomName}</strong> •
            Check-in {formatBahiaTime(encounter.checkedInAt)}
          </p>
          <QueueVisitFacts {...encounter} />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {encounter.status === "CALLED" ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                {...{ [START_ENCOUNTER_ATTRIBUTE]: encounter.id }}
                onClick={() => onTransition(encounter, "IN_PROGRESS")}
                aria-label={`Iniciar Atendimento de ${name}`}
                className="inline-flex items-center justify-center rounded-xl bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? "Atualizando..." : "Iniciar Atendimento"}
              </button>
              <Link
                href={recordHref}
                aria-label={`Ver Prontuário de ${name}`}
                className="inline-flex items-center justify-center rounded-xl border border-neutral-200 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-700 transition hover:bg-primary-100 hover:text-neutral-900"
              >
                Ver Prontuário
              </Link>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onTransition(encounter, "WAITING")}
                aria-label={`Voltar ${name} para a fila`}
                className="inline-flex items-center justify-center rounded-xl border border-neutral-300 bg-white px-2.5 py-2 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50 disabled:opacity-60"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onTransition(encounter, "NO_SHOW")}
                aria-label={`Faltou: registrar falta de ${name}`}
                className="inline-flex items-center justify-center rounded-xl border border-danger-200 bg-danger-50/70 px-2.5 py-2 text-xs font-medium text-danger-700 transition hover:bg-danger-100 disabled:opacity-60"
              >
                Faltou
              </button>
            </>
          ) : (
            <>
              <Link
                href={recordHref}
                {...{ [OPEN_RECORD_ATTRIBUTE]: encounter.id }}
                aria-label={`${openRecordLabel} de ${name}`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
              >
                {isPsychologistOnly ? (
                  <LockIcon className="h-3.5 w-3.5 text-primary-200" />
                ) : (
                  <svg
                    className="h-3.5 w-3.5 text-primary-200"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M4.5 2A1.5 1.5 0 0 0 3 3.5v13A1.5 1.5 0 0 0 4.5 18h11a1.5 1.5 0 0 0 1.5-1.5V7.621a1.5 1.5 0 0 0-.44-1.06l-4.12-4.122A1.5 1.5 0 0 0 11.378 2H4.5Zm2.25 8.5a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-6.5Zm0 3a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-6.5Z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
                <span>{openRecordLabel}</span>
              </Link>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onTransition(encounter, "FINISHED")}
                aria-label={`Finalizar atendimento de ${name}`}
                className="inline-flex items-center justify-center rounded-xl border border-success-300 bg-success-50 px-3.5 py-2 text-xs font-semibold text-success-900 shadow-2xs transition hover:bg-success-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? "Finalizando..." : "Finalizar"}
              </button>
            </>
          )}
        </div>
      </div>

      {isInProgress && isPsychologist && (
        <div className="mt-3 border-t border-neutral-100 pt-2.5">
          <div className="flex items-center gap-2 rounded-lg border border-accent-200 bg-accent-50/70 px-3 py-1.5 text-[11px] font-medium text-accent-900">
            <LockIcon className="h-3.5 w-3.5 shrink-0 text-accent-600" />
            <span>Prontuário Psicológico sigiloso — acesso restrito (CFP/CRP)</span>
          </div>
        </div>
      )}
    </article>
  );
}
