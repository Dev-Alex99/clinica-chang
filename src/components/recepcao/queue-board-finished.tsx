"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatTimeBahia } from "./types";
import type { EncounterQueueItemDto } from "./types";

interface FinishedTodayProps {
  /** Today's finished, cancelled and no-show encounters. */
  readonly items: readonly EncounterQueueItemDto[];
  /** The documents control of a finished encounter. */
  readonly renderDocuments: (item: EncounterQueueItemDto) => ReactNode;
}

/** "Finalizados hoje": collapsed by default, so the waiting room stays the page's focus. */
export function FinishedToday({ items, renderDocuments }: FinishedTodayProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section
      aria-label="Finalizados hoje"
      className="rounded-lg border border-neutral-200 bg-white"
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls="queue-finished-list"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-4 py-3 text-left text-sm font-semibold text-neutral-900 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600"
      >
        <span className="tabular-nums">Finalizados hoje ({items.length})</span>
        <span className="inline-flex items-center gap-1 text-sm font-medium text-primary-700">
          {isOpen ? "Ocultar" : "Mostrar"}
          {isOpen ? <ChevronUpIcon size="sm" /> : <ChevronDownIcon size="sm" />}
        </span>
      </button>
      {isOpen && (
        <div id="queue-finished-list" className="border-t border-neutral-200 p-3">
          {items.length === 0 ? (
            <EmptyState
              title="Nenhum atendimento encerrado hoje"
              description="Os atendimentos finalizados, cancelados e as faltas aparecem aqui."
            />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {items.map((item) => (
                <li key={item.id} className="px-1 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-mono text-xs font-semibold tabular-nums text-neutral-600">
                        {item.queueNumber}
                      </span>
                      <span className="font-semibold text-neutral-900">
                        {item.patientDisplayName}
                      </span>
                      <span className="text-xs text-neutral-600">
                        {item.professionalName} · {item.roomName}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs tabular-nums text-neutral-600">
                        Chegada {formatTimeBahia(item.checkedInAt)}
                      </span>
                      <StatusBadge kind="encounter" status={item.status} />
                    </div>
                  </div>
                  {item.status === "FINISHED" && renderDocuments(item)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
