import Link from "next/link";
import { useState } from "react";
import type { EncounterQueueItemDto } from "../doctor-queue-schemas";
import { COMPLETED_STATUS_META, formatBahiaTime } from "./queue-presentation";

type CompletedEncounter = EncounterQueueItemDto & { readonly status: "FINISHED" | "NO_SHOW" | "CANCELLED" };

export interface CompletedTodaySectionProps {
  readonly encounters: readonly CompletedEncounter[];
  readonly getRecordHref: (encounterId: string) => string;
}

/** Today's closed encounters (finished, no-show, cancelled), collapsed by default. */
export function CompletedTodaySection({ encounters, getRecordHref }: CompletedTodaySectionProps) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  return (
    <section aria-labelledby="completed-today-heading">
      <div className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
        <button
          type="button"
          id="completed-today-heading"
          aria-expanded={isOpen}
          aria-controls="completed-today-panel"
          onClick={() => setIsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-[#E6F6F8]/50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#1E7A84]"
        >
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-[#263547]">
              Finalizados Hoje
            </span>
            <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
              {encounters.length}
            </span>
          </div>
          <svg
            className={`h-4 w-4 text-slate-500 transition-transform ${
              isOpen ? "rotate-180" : ""
            }`}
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
          <div id="completed-today-panel" className="border-t border-slate-100">
            {encounters.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-slate-500">
                Nenhum atendimento encerrado até o momento hoje.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {encounters.map((encounter) => {
                  const statusMeta = COMPLETED_STATUS_META[encounter.status];
                  const closedAt = encounter.finishedAt ?? encounter.updatedAt;

                  return (
                    <li
                      key={encounter.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                          {encounter.queueNumber}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800">
                            {encounter.patientDisplayName}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {encounter.specialtyName} • {formatBahiaTime(closedAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {encounter.status === "FINISHED" && (
                          <Link
                            href={getRecordHref(encounter.id)}
                            aria-label={`Prontuário de ${encounter.patientDisplayName}`}
                            className="inline-flex items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition hover:bg-[#D5EFF3] hover:text-[#263547]"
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
