"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { z } from "zod";
import { APPOINTMENT_STATUS_LABELS, APPOINTMENT_STATUS_STYLES } from "@/components/recepcao/types";
import { QUEUE_VISIT_TYPE_LABELS } from "@/components/shared/queue-visit-facts";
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

function formatDayHeading(isoDate: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(`${isoDate}T12:00:00.000Z`));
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
    <li className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-semibold text-neutral-900">
          <span className="mr-1.5 font-mono tabular-nums text-neutral-600">
            {formatTime(item.scheduledStart)}
          </span>
          {item.patientDisplayName}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-600">
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-semibold text-neutral-700 ring-1 ring-inset ring-neutral-200">
            {QUEUE_VISIT_TYPE_LABELS[item.appointmentType]}
          </span>
          <span>{item.specialtyName}</span>
          {item.hasTriage && (
            <span className="rounded-full bg-primary-50 px-2 py-0.5 font-semibold text-primary-700 ring-1 ring-inset ring-neutral-200">
              Triagem feita
            </span>
          )}
        </div>
        {item.receptionNote !== null && (
          <p className="truncate text-[11px] italic text-neutral-600" title={item.receptionNote}>
            {item.receptionNote}
          </p>
        )}
      </div>
      <span
        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${APPOINTMENT_STATUS_STYLES[item.status]}`}
      >
        {APPOINTMENT_STATUS_LABELS[item.status]}
      </span>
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

  return (
    <section aria-labelledby="professional-agenda-heading" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <h2 id="professional-agenda-heading" className="text-sm font-bold text-neutral-900">
          Minha Agenda
        </h2>
        <div
          role="tablist"
          aria-label="Período da agenda"
          className="flex gap-1 rounded-lg bg-neutral-100 p-0.5"
        >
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
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold text-neutral-600 transition aria-selected:bg-white aria-selected:text-neutral-900 aria-selected:shadow-2xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
            >
              {/* A dot, not only colour, marks the selected period (WCAG 1.4.1). */}
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${range === option ? "bg-primary-600" : "bg-transparent"}`}
              />
              {RANGE_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div role="tabpanel" aria-labelledby={`agenda-tab-${range}`}>
        {error !== null ? (
          <p
            role="alert"
            className="rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-800"
          >
            {error}
          </p>
        ) : agenda === null ? (
          <div className="h-24 animate-pulse rounded-2xl border border-neutral-200 bg-white" />
        ) : agenda.items.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200/80 bg-white p-5 text-center text-xs text-neutral-500">
            {range === "TODAY"
              ? "Nenhuma consulta agendada para hoje."
              : "Nenhuma consulta agendada nesta semana."}
          </p>
        ) : (
          <div className="space-y-2">
            {groupByDay(agenda.items).map(([day, dayItems]) => (
              <div
                key={day}
                className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xs"
              >
                {range === "WEEK" && (
                  <h3 className="border-b border-neutral-100 bg-neutral-50 px-3 py-1.5 text-[11px] font-semibold capitalize text-neutral-600">
                    {formatDayHeading(day)}
                  </h3>
                )}
                <ul
                  aria-label={`Consultas de ${formatDayHeading(day)}`}
                  className="divide-y divide-neutral-100"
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
    </section>
  );
}
