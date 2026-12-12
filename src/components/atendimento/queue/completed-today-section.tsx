import { useState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { ChevronDownIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import type { EncounterQueueItemDto } from "../doctor-queue-schemas";
import { formatBahiaTime } from "./queue-presentation";

type CompletedEncounter = EncounterQueueItemDto & {
  readonly status: "FINISHED" | "NO_SHOW" | "CANCELLED";
};

export interface CompletedTodaySectionProps {
  readonly encounters: readonly CompletedEncounter[];
  readonly getRecordHref: (encounterId: string) => string;
}

/** Today's closed encounters (finished, no-show, cancelled), collapsed by default. */
export function CompletedTodaySection({ encounters, getRecordHref }: CompletedTodaySectionProps) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  return (
    <section
      aria-labelledby="completed-today-heading"
      className="rounded-lg border border-neutral-200 bg-white"
    >
      <h2>
        <button
          type="button"
          id="completed-today-heading"
          aria-expanded={isOpen}
          aria-controls="completed-today-panel"
          onClick={() => setIsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-left hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
        >
          <span className="text-base font-semibold text-neutral-900">
            Finalizados hoje{" "}
            <span className="text-sm font-medium tabular-nums text-neutral-600">
              ({encounters.length})
            </span>
          </span>
          <span className={`text-neutral-600 transition-transform ${isOpen ? "rotate-180" : ""}`}>
            <ChevronDownIcon size="md" />
          </span>
        </button>
      </h2>

      {isOpen && (
        <div id="completed-today-panel" className="border-t border-neutral-200 px-4 py-3">
          {encounters.length === 0 ? (
            <p className="py-2 text-center text-sm text-neutral-600">
              Nenhum atendimento encerrado até o momento hoje.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-200">
              {encounters.map((encounter) => {
                const closedAt = encounter.finishedAt ?? encounter.updatedAt;
                return (
                  <li
                    key={encounter.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 font-mono text-xs font-medium text-neutral-700">
                        {encounter.queueNumber}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold break-words text-neutral-900">
                          {encounter.patientDisplayName}
                        </p>
                        <p className="text-xs text-neutral-600">
                          {encounter.specialtyName} • {formatBahiaTime(closedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <StatusBadge kind="encounter" status={encounter.status} />
                      {encounter.status === "FINISHED" && (
                        <ButtonLink href={getRecordHref(encounter.id)} size="sm" variant="ghost">
                          Prontuário{" "}
                          <span className="sr-only">de {encounter.patientDisplayName}</span>
                        </ButtonLink>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
