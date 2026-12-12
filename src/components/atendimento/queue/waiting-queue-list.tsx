import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { Button } from "@/components/ui/button";
import { ClockIcon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { EmptyWaitingQueue } from "../called-encounter-focus";
import type { EncounterQueueItemDto, EncounterStatus } from "../doctor-queue-schemas";
import {
  computeElapsedMinutes,
  formatBahiaTime,
  formatWaitDuration,
  getWaitBadgeClass,
  PriorityBadge,
} from "./queue-presentation";

export interface WaitingQueueListProps {
  readonly encounters: readonly EncounterQueueItemDto[];
  readonly nowMs: number;
  readonly highlightedIds: ReadonlySet<string>;
  readonly pendingActionId: string | null;
  readonly onTransition: (encounter: EncounterQueueItemDto, targetStatus: EncounterStatus) => void;
}

/**
 * "Próximos na fila": who waits, in legal priority and arrival order. Each row's "Chamar" is
 * secondary: the page's one primary action is "Chamar próximo" in the queue's header.
 */
export function WaitingQueueList({
  encounters,
  nowMs,
  highlightedIds,
  pendingActionId,
  onTransition,
}: WaitingQueueListProps) {
  return (
    <Panel
      title="Próximos na fila"
      actions={
        <span className="text-sm tabular-nums text-neutral-600">
          {encounters.length === 1 ? "1 aguardando" : `${encounters.length} aguardando`}
        </span>
      }
    >
      {encounters.length === 0 ? (
        <EmptyWaitingQueue />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-neutral-600">Prioridade legal e ordem de chegada.</p>
          <ul className="divide-y divide-neutral-200">
            {encounters.map((encounter, index) => {
              const waitMinutes = computeElapsedMinutes(encounter.checkedInAt, nowMs);
              const isHighlighted = highlightedIds.has(encounter.id);
              const isBusy = pendingActionId === encounter.id;

              return (
                <li
                  key={encounter.id}
                  className={`-mx-2 flex flex-col gap-3 rounded-md px-2 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                    isHighlighted ? "bg-primary-50" : ""
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-9 min-w-12 shrink-0 items-center justify-center rounded-md bg-neutral-100 px-1.5 font-mono text-xs font-semibold text-neutral-800">
                      {encounter.queueNumber}
                    </span>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold break-words text-neutral-900">
                          {encounter.patientDisplayName}
                        </span>
                        <PriorityBadge priority={encounter.priorityLevel} />
                        {index === 0 && (
                          <span className="rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-800">
                            Próximo
                          </span>
                        )}
                        {isHighlighted && (
                          <span className="rounded-full bg-primary-600 px-2 py-0.5 text-xs font-medium text-white">
                            Novo
                          </span>
                        )}
                      </div>

                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-600">
                        <span>{encounter.specialtyName}</span>
                        <span aria-hidden="true">•</span>
                        <span>{encounter.roomName}</span>
                        <span aria-hidden="true">•</span>
                        <span className="tabular-nums">
                          Check-in {formatBahiaTime(encounter.checkedInAt)}
                        </span>
                      </p>
                      <QueueVisitFacts {...encounter} />
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-between gap-2.5 sm:justify-end">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${getWaitBadgeClass(waitMinutes)}`}
                    >
                      <ClockIcon size="sm" />
                      {formatWaitDuration(waitMinutes)}
                    </span>

                    <Button
                      size="sm"
                      disabled={pendingActionId !== null && !isBusy}
                      loading={isBusy}
                      onClick={() => onTransition(encounter, "CALLED")}
                      aria-label={`Chamar ${encounter.patientDisplayName}`}
                    >
                      Chamar
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}
