import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import type { EncounterQueueItemDto, EncounterStatus } from "../doctor-queue-schemas";
import { computeElapsedMinutes, formatBahiaTime, formatWaitDuration, getWaitBadgeClass, PriorityBadge } from "./queue-presentation";

export interface WaitingQueueListProps {
  readonly encounters: readonly EncounterQueueItemDto[];
  readonly nowMs: number;
  readonly highlightedIds: ReadonlySet<string>;
  readonly pendingActionId: string | null;
  readonly onTransition: (encounter: EncounterQueueItemDto, targetStatus: EncounterStatus) => void;
}

/** "Próximos na Fila": who waits, in legal priority and arrival order, with "Chamar". */
export function WaitingQueueList({ encounters, nowMs, highlightedIds, pendingActionId, onTransition }: WaitingQueueListProps) {
  return (
    <section
      aria-labelledby="waiting-queue-heading"
      className="space-y-2.5 lg:col-span-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <h2
            id="waiting-queue-heading"
            className="text-sm font-bold text-[#263547]"
          >
            Próximos na Fila
          </h2>
          <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
            {encounters.length}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          Prioridade legal e ordem de chegada
        </p>
      </div>

      {encounters.length === 0 ? (
        <div className="rounded-2xl border border-[#C3E7EC]/80 bg-white p-8 text-center shadow-xs">
          <p className="text-sm font-semibold text-[#263547]">
            Nenhum paciente aguardando no momento.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Você será notificado assim que a recepção encaminhar o próximo.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
          {encounters.map((encounter, index) => {
            const waitMinutes = computeElapsedMinutes(encounter.checkedInAt, nowMs);
            const isHighlighted = highlightedIds.has(encounter.id);
            const isBusy = pendingActionId === encounter.id;

            return (
              <li
                key={encounter.id}
                className={`flex flex-col gap-3 px-4 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                  isHighlighted ? "bg-[#E6F6F8]/80" : "hover:bg-[#E6F6F8]/35"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E6F6F8] font-mono text-xs font-bold text-[#263547]">
                    {encounter.queueNumber}
                  </div>

                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-[#263547]">
                        {encounter.patientDisplayName}
                      </span>
                      <PriorityBadge priority={encounter.priorityLevel} />
                      {index === 0 && (
                        <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-[10px] font-semibold text-[#1E7A84] ring-1 ring-inset ring-[#C3E7EC]">
                          Próximo
                        </span>
                      )}
                      {isHighlighted && (
                        <span className="rounded-full bg-[#1E7A84] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Novo
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span>{encounter.specialtyName}</span>
                      <span aria-hidden="true">•</span>
                      <span>{encounter.roomName}</span>
                      <span aria-hidden="true">•</span>
                      <span className="tabular-nums">
                        Check-in {formatBahiaTime(encounter.checkedInAt)}
                      </span>
                    </div>
                    <QueueVisitFacts {...encounter} />
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-2.5 sm:justify-end">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${getWaitBadgeClass(waitMinutes)}`}
                  >
                    <svg
                      className="h-3 w-3"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z"
                        clipRule="evenodd"
                      />
                    </svg>
                    {formatWaitDuration(waitMinutes)}
                  </span>

                  <button
                    type="button"
                    disabled={pendingActionId !== null}
                    onClick={() => onTransition(encounter, "CALLED")}
                    aria-label={`Chamar ${encounter.patientDisplayName}`}
                    className="inline-flex items-center justify-center rounded-lg bg-[#263547] px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#1B2735] focus:outline-none focus:ring-2 focus:ring-[#1E7A84] focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isBusy ? "Chamando..." : "Chamar"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
