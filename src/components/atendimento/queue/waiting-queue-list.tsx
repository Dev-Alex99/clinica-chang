import { QueueCardHeading } from "@/components/shared/queue-card-heading";
import { QueueVisitFacts } from "@/components/shared/queue-visit-facts";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { EmptyWaitingQueue } from "../called-encounter-focus";
import type { EncounterQueueItemDto, EncounterStatus } from "../doctor-queue-schemas";
import { computeElapsedMinutes, formatBahiaTime } from "./queue-presentation";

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
            {encounters.map((encounter) => {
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
                  <div className="min-w-0 flex-1 space-y-1">
                    <QueueCardHeading
                      queueNumber={encounter.queueNumber}
                      patientName={encounter.patientDisplayName}
                      nameAs="span"
                      waitMinutes={waitMinutes}
                      badge={
                        isHighlighted ? (
                          <span className="rounded-full bg-primary-600 px-2 py-0.5 text-xs font-medium text-white">
                            Novo
                          </span>
                        ) : undefined
                      }
                      priority={encounter.priorityLevel}
                      destination={[encounter.specialtyName, encounter.roomName]}
                    />
                    <QueueVisitFacts
                      lead={[`Check-in ${formatBahiaTime(encounter.checkedInAt)}`]}
                      {...encounter}
                    />
                  </div>

                  <div className="flex shrink-0 justify-end">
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
