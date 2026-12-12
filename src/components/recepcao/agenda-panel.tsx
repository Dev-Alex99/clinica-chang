"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { useAgendaActions } from "./agenda-panel-actions";
import type { AgendaNotice } from "./agenda-panel-actions";
import { AgendaDayView } from "./agenda-panel-day";
import { AgendaListView } from "./agenda-panel-list";
import {
  addDaysIso,
  agendaViewFromPath,
  daySlotsResponseSchema,
  agendaQuery,
  initialAgendaDate,
  weekOccupancyResponseSchema,
} from "./agenda-panel-model";
import type {
  AgendaViewMode,
  BookingRequest,
  DaySlotsGridDto,
  WeekOccupancyDto,
} from "./agenda-panel-model";
import { AgendaToolbar } from "./agenda-panel-toolbar";
import { AgendaWeekView } from "./agenda-panel-week";
import { appointmentsListResponseSchema, getTodayBahiaIso, parseApiError } from "./types";
import type { AppointmentListItemDto, ClinicCatalogDto } from "./types";

// Both dialogs are opened on demand: their code loads on first use (spec 05, ticket 04).
const ScheduleConfigModal = dynamic(
  () => import("./schedule-config-modal").then((module) => module.ScheduleConfigModal),
  { ssr: false },
);
const AgendaBookingDialog = dynamic(
  () => import("./agenda-panel-booking").then((module) => module.AgendaBookingDialog),
  { ssr: false },
);

export interface AgendaPanelProps {
  readonly catalog: ClinicCatalogDto;
  readonly onCheckedIn?: () => void;
}

type ViewData =
  | { readonly view: "day"; readonly grid: DaySlotsGridDto }
  | { readonly view: "week"; readonly week: WeekOccupancyDto }
  | { readonly view: "list"; readonly appointments: readonly AppointmentListItemDto[] };

const LOAD_ERRORS: Readonly<Record<AgendaViewMode, string>> = {
  day: "Não foi possível carregar a grade do dia.",
  week: "Não foi possível carregar a semana.",
  list: "Não foi possível carregar os agendamentos.",
};

async function loadView(
  view: AgendaViewMode,
  date: string,
  professionalId: string,
): Promise<ViewData | { readonly error: string }> {
  const params = new URLSearchParams({ date });
  if (view !== "list") params.set("mode", view);
  if (professionalId.length > 0) params.set("professionalId", professionalId);
  const path = view === "list" ? "/api/v1/appointments" : "/api/v1/appointments/slots";
  const response = await apiFetch(`${path}?${params.toString()}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const rawBody: unknown = await response.json().catch(() => null);
  if (!response.ok) return { error: parseApiError(rawBody, LOAD_ERRORS[view]).message };
  if (view === "day") {
    const parsed = daySlotsResponseSchema.safeParse(rawBody);
    return parsed.success ? { view, grid: parsed.data.data } : { error: LOAD_ERRORS[view] };
  }
  if (view === "week") {
    const parsed = weekOccupancyResponseSchema.safeParse(rawBody);
    return parsed.success ? { view, week: parsed.data.data } : { error: LOAD_ERRORS[view] };
  }
  const parsed = appointmentsListResponseSchema.safeParse(rawBody);
  return parsed.success ? { view, appointments: parsed.data.data } : { error: LOAD_ERRORS[view] };
}

/**
 * The reception's agenda (Recepção › Agenda): the day grid, the week and the list, at
 * `/recepcao/agenda`, `/semana` and `/lista`. The date and the professional filter live in the
 * URL (`?data=&profissional=`), so a reload or a shared link opens the same agenda.
 */
export function AgendaPanel({ catalog, onCheckedIn }: AgendaPanelProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = agendaViewFromPath(pathname);
  const [date, setDate] = useState(() => initialAgendaDate(searchParams.get("data")));
  const [professionalId, setProfessionalId] = useState(
    () => searchParams.get("profissional") ?? "",
  );
  const [data, setData] = useState<ViewData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<AgendaNotice | null>(null);
  // A notice speaks of the day it was given on: opening another day or view drops it.
  const [noticeContext, setNoticeContext] = useState(`${view}|${date}`);
  if (noticeContext !== `${view}|${date}`) {
    setNoticeContext(`${view}|${date}`);
    setNotice(null);
  }
  const [scheduleConfig, setScheduleConfig] = useState<{ readonly professionalId?: string } | null>(
    null,
  );
  const [booking, setBooking] = useState<BookingRequest | null>(null);
  const beginRequest = useLatestRequest();
  const todayIso = getTodayBahiaIso();

  const refresh = useCallback(async () => {
    const isLatest = beginRequest();
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await loadView(view, date, professionalId);
      if (!isLatest()) return;
      if ("error" in result) setLoadError(result.error);
      else setData(result);
    } catch {
      if (isLatest()) setLoadError("Não foi possível falar com o servidor. Verifique a conexão.");
    } finally {
      if (isLatest()) setIsLoading(false);
    }
  }, [view, date, professionalId, beginRequest]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A step to the previous or next day adds a history entry (QA F16), so the browser's Back
  // returns to the day before; typing a date or changing the filter only rewrites the URL.
  const pushNextUrl = useRef(false);

  // Keep the date and the filter in the URL without a navigation.
  useEffect(() => {
    if (pathname === null) return;
    const params = Object.entries(agendaQuery(date, todayIso, professionalId)).filter(
      ([, value]) => value.length > 0,
    );
    const query = new URLSearchParams(params).toString();
    const next = query.length > 0 ? `${pathname}?${query}` : pathname;
    const push = pushNextUrl.current;
    pushNextUrl.current = false;
    if (`${window.location.pathname}${window.location.search}` === next) return;
    if (push) window.history.pushState(window.history.state, "", next);
    else window.history.replaceState(window.history.state, "", next);
  }, [pathname, date, professionalId, todayIso]);

  // Back and Forward bring the day and the filter of that entry back.
  useEffect(() => {
    const restore = (): void => {
      const params = new URLSearchParams(window.location.search);
      setDate(initialAgendaDate(params.get("data")));
      setProfessionalId(params.get("profissional") ?? "");
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  const actions = useAgendaActions({ catalog, notify: setNotice, refresh, onCheckedIn });
  const visible = data?.view === view ? data : null;
  const filter = professionalId.length > 0 ? professionalId : undefined;

  return (
    <section aria-label="Agenda da clínica" className="flex flex-col gap-4">
      <AgendaToolbar
        view={view}
        date={date}
        todayIso={todayIso}
        weekRange={
          visible?.view === "week"
            ? { start: visible.week.weekStart, end: visible.week.weekEnd }
            : null
        }
        professionalId={professionalId}
        professionals={catalog.professionals}
        onDateChange={setDate}
        onStep={(direction) => {
          pushNextUrl.current = true;
          setDate((prev) => addDaysIso(prev, direction * (view === "week" ? 7 : 1)));
        }}
        onProfessionalChange={setProfessionalId}
        onConfigureSchedule={() =>
          setScheduleConfig(filter === undefined ? {} : { professionalId: filter })
        }
        onEncaixe={() => setBooking({ date, isWalkIn: true, professionalId: filter })}
      />

      {notice === null ? null : (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <InlineAlert tone={notice.tone === "error" ? "error" : "success"}>
              {notice.text}
            </InlineAlert>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
            Fechar
          </Button>
        </div>
      )}
      {loadError === null ? null : <InlineAlert tone="error">{loadError}</InlineAlert>}

      {visible === null ? (
        isLoading ? (
          <LoadingState label="Carregando a agenda" rows={6} />
        ) : null
      ) : visible.view === "day" ? (
        <AgendaDayView
          grid={visible.grid}
          date={date}
          todayIso={todayIso}
          actions={actions}
          onBook={setBooking}
          onConfigureSchedule={(id) => setScheduleConfig({ professionalId: id })}
        />
      ) : visible.view === "week" ? (
        <AgendaWeekView week={visible.week} todayIso={todayIso} />
      ) : (
        <AgendaListView appointments={visible.appointments} todayIso={todayIso} actions={actions} />
      )}

      {actions.overlays}

      {scheduleConfig === null ? null : (
        <ScheduleConfigModal
          catalog={catalog}
          initialProfessionalId={scheduleConfig.professionalId}
          onClose={() => setScheduleConfig(null)}
          onSaved={(professionalName, customMessage) => {
            setNotice({
              tone: "success",
              text: customMessage ?? `Horários de ${professionalName} salvos.`,
            });
            void refresh();
          }}
        />
      )}
      {booking === null ? null : (
        <AgendaBookingDialog
          catalog={catalog}
          request={booking}
          onClose={() => setBooking(null)}
          onBooked={(message) => {
            setBooking(null);
            setNotice({ tone: "success", text: message });
            void refresh();
          }}
        />
      )}
    </section>
  );
}
