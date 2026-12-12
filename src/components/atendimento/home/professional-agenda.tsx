"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { z } from "zod";
import { QUEUE_VISIT_TYPE_LABELS } from "@/components/shared/queue-visit-facts";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatLongDatePtBr } from "@/lib/format/dates";
import { apiFetch } from "@/lib/client/api-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { AGENDA_RANGES, professionalAgendaSchema } from "@/lib/home/agenda-items";
import type {
  AgendaItem,
  AgendaRange,
  ProfessionalAgenda as AgendaData,
} from "@/lib/home/agenda-items";

const BAHIA_TIMEZONE = "America/Bahia";
const agendaResponseSchema = z.object({ data: professionalAgendaSchema });

const RANGE_LABELS: Readonly<Record<AgendaRange, string>> = { TODAY: "Hoje", WEEK: "Semana" };

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function clinicDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BAHIA_TIMEZONE }).format(new Date(iso));
}

/** "Sábado, 12 de dezembro": a clinic day (`YYYY-MM-DD`) read at noon, so no zone moves it. */
function formatDayHeading(isoDate: string): string {
  return formatLongDatePtBr(new Date(`${isoDate}T12:00:00.000Z`), "sentence-start");
}

/** The appointments grouped by clinic day, in the order the server sent them. */
function groupByDay(
  items: readonly AgendaItem[],
): ReadonlyArray<readonly [string, readonly AgendaItem[]]> {
  const days = new Map<string, AgendaItem[]>();
  for (const item of items) {
    const day = clinicDay(item.scheduledStart);
    const list = days.get(day) ?? [];
    list.push(item);
    days.set(day, list);
  }
  return [...days.entries()];
}

function AgendaRow({ item }: { readonly item: AgendaItem }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-semibold break-words text-neutral-900">
          <span className="mr-2 font-mono font-medium tabular-nums text-neutral-600">
            {formatTime(item.scheduledStart)}
          </span>
          {item.patientDisplayName}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-600">
          <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 font-medium text-neutral-700">
            {QUEUE_VISIT_TYPE_LABELS[item.appointmentType]}
          </span>
          <span>{item.specialtyName}</span>
          {item.hasTriage && (
            <span className="rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 font-medium text-primary-800">
              Triagem feita
            </span>
          )}
        </div>
        {item.receptionNote !== null && (
          <p className="text-xs break-words text-neutral-600 italic">{item.receptionNote}</p>
        )}
      </div>
      <StatusBadge kind="appointment" status={item.status} />
    </li>
  );
}

export interface ProfessionalAgendaProps {
  /** Bumped by the home page when the queue changes, so a check-in shows here too. */
  readonly refreshToken: number;
}

/**
 * The professional's own appointments, read-only (spec 03, D6): "Hoje" and "Semana", with status,
 * visit type, reception note and triage. A patient checking in is announced politely.
 */
export function ProfessionalAgenda({ refreshToken }: ProfessionalAgendaProps) {
  const [range, setRange] = useState<AgendaRange>("TODAY");
  const [agenda, setAgenda] = useState<AgendaData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string>("");
  const checkedInRef = useRef<ReadonlySet<string> | null>(null);
  const tabRefs = useRef<Partial<Record<AgendaRange, HTMLButtonElement | null>>>({});
  const beginRequest = useLatestRequest();

  const loadAgenda = useCallback(
    async (target: AgendaRange) => {
      const isLatest = beginRequest();
      try {
        const response = await apiFetch(`/api/v1/agenda?range=${target}`, { cache: "no-store" });
        if (!isLatest()) {
          return;
        }
        const parsed = agendaResponseSchema.safeParse(await response.json().catch(() => null));
        if (!response.ok || !parsed.success) {
          setError("Não foi possível carregar sua agenda.");
          return;
        }
        const next = parsed.data.data;
        const checkedIn = new Set(
          next.items
            .filter((item) => item.status === "CHECKED_IN")
            .map((item) => item.appointmentId),
        );
        const previous = checkedInRef.current;
        if (previous !== null) {
          const arrivals = next.items.filter(
            (item) => item.status === "CHECKED_IN" && !previous.has(item.appointmentId),
          );
          if (arrivals.length > 0) {
            setAnnouncement(
              arrivals
                .map(
                  (item) =>
                    `${item.patientDisplayName} chegou (horário das ${formatTime(item.scheduledStart)}).`,
                )
                .join(" "),
            );
          }
        }
        checkedInRef.current = checkedIn;
        setError(null);
        setAgenda(next);
      } catch {
        if (isLatest()) {
          setError("Falha de comunicação ao carregar sua agenda.");
        }
      }
    },
    [beginRequest],
  );

  useEffect(() => {
    void loadAgenda(range);
  }, [loadAgenda, range, refreshToken]);

  function selectRange(next: AgendaRange): void {
    if (next !== range) {
      checkedInRef.current = null;
      setAgenda(null);
      setRange(next);
    }
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    event.preventDefault();
    const index = AGENDA_RANGES.indexOf(range);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? AGENDA_RANGES.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + AGENDA_RANGES.length) %
            AGENDA_RANGES.length;
    const next = AGENDA_RANGES[nextIndex] ?? range;
    selectRange(next);
    tabRefs.current[next]?.focus();
  }

  const rangeTabs = (
    <div role="tablist" aria-label="Período da agenda" className="flex gap-1">
      {AGENDA_RANGES.map((option) => (
        <button
          key={option}
          ref={(element) => {
            tabRefs.current[option] = element;
          }}
          type="button"
          role="tab"
          id={`agenda-tab-${option}`}
          aria-selected={range === option}
          tabIndex={range === option ? 0 : -1}
          onClick={() => selectRange(option)}
          onKeyDown={onTabKeyDown}
          className="relative inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 aria-selected:text-primary-700 aria-selected:after:absolute aria-selected:after:inset-x-2 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary-600 pointer-coarse:h-11"
        >
          {RANGE_LABELS[option]}
        </button>
      ))}
    </div>
  );

  return (
    <Panel title="Minha agenda" actions={rangeTabs}>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div role="tabpanel" aria-labelledby={`agenda-tab-${range}`}>
        {error !== null ? (
          <InlineAlert tone="error">{error}</InlineAlert>
        ) : agenda === null ? (
          <LoadingState label="Carregando sua agenda" rows={3} />
        ) : agenda.items.length === 0 ? (
          <EmptyState
            title={
              range === "TODAY"
                ? "Nenhuma consulta agendada para hoje."
                : "Nenhuma consulta agendada nesta semana."
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            {groupByDay(agenda.items).map(([day, dayItems]) => (
              <div key={day} className="flex flex-col gap-2">
                {range === "WEEK" && (
                  <h3 className="text-sm font-semibold text-neutral-700">
                    {formatDayHeading(day)}
                  </h3>
                )}
                <ul
                  aria-label={`Consultas de ${formatDayHeading(day)}`}
                  className="divide-y divide-neutral-200"
                >
                  {dayItems.map((item) => (
                    <AgendaRow key={item.appointmentId} item={item} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
