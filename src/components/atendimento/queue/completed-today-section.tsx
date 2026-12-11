import Link from "next/link";
import { useState } from "react";
import type { EncounterQueueItemDto } from "../doctor-queue-schemas";
import { COMPLETED_STATUS_META, formatBahiaTime } from "./queue-presentation";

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
    <section aria-labelledby="completed-today-heading">
      <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xs">
        <button
          type="button"
          id="completed-today-heading"
          aria-expanded={isOpen}
          aria-controls="completed-today-panel"
          onClick={() => setIsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-primary-50/50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-600"
        >
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-neutral-900">Finalizados Hoje</span>
            <span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-neutral-900">
              {encounters.length}
            </span>
          </div>
          <svg
            className={`h-4 w-4 text-neutral-500 transition-transform ${isOpen ? "rotate-180" : ""}`}
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
              clipRule="evenodd"
            />
          </svg>
        </button>

        {isOpen && (
          <div id="completed-today-panel" className="border-t border-neutral-100">
            {encounters.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-neutral-500">
                Nenhum atendimento encerrado até o momento hoje.
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {encounters.map((encounter) => {
                  const statusMeta = COMPLETED_STATUS_META[encounter.status];
                  const closedAt = encounter.finishedAt ?? encounter.updatedAt;

                  return (
                    <li
                      key={encounter.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-neutral-600">
                          {encounter.queueNumber}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-neutral-800">
                            {encounter.patientDisplayName}
                          </p>
                          <p className="truncate text-[11px] text-neutral-500">
                            {encounter.specialtyName} • {formatBahiaTime(closedAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {encounter.status === "FINISHED" && (
                          <Link
                            href={getRecordHref(encounter.id)}
                            aria-label={`Prontuário de ${encounter.patientDisplayName}`}
                            className="inline-flex items-center rounded-lg border border-neutral-200 bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700 transition hover:bg-primary-100 hover:text-neutral-900"
                          >
                            Prontuário
                          </Link>
                        )}
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
