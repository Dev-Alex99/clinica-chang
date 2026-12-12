"use client";

import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon, ClockIcon, PlusIcon } from "@/components/ui/icons";
import { SubNav } from "@/components/ui/sub-nav";
import { AGENDA_VIEWS, agendaQuery, formatAgendaDate } from "./agenda-panel-model";
import type { AgendaViewMode } from "./agenda-panel-model";
import { formatIsoDateToBr } from "./types";
import type { ClinicCatalogDto } from "./types";

interface AgendaToolbarProps {
  readonly view: AgendaViewMode;
  readonly date: string;
  readonly todayIso: string;
  /** The week the week view shows, once loaded. */
  readonly weekRange: { readonly start: string; readonly end: string } | null;
  readonly professionalId: string;
  readonly professionals: ClinicCatalogDto["professionals"];
  readonly onDateChange: (date: string) => void;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onProfessionalChange: (professionalId: string) => void;
  readonly onConfigureSchedule: () => void;
  readonly onEncaixe: () => void;
}

const CONTROL =
  "h-10 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11";

function heading(
  view: AgendaViewMode,
  date: string,
  weekRange: AgendaToolbarProps["weekRange"],
): string {
  if (view === "week") {
    return weekRange === null
      ? "Semana"
      : `Semana de ${formatIsoDateToBr(weekRange.start)} a ${formatIsoDateToBr(weekRange.end)}`;
  }
  return formatAgendaDate(date, "sentence-start");
}

/** Dia / Semana / Lista, the date with previous, next and Hoje, the professional filter. */
export function AgendaToolbar(props: AgendaToolbarProps) {
  const { view, date, todayIso } = props;
  // Fixed ids: the toolbar renders once per page, and the server and the client must agree
  // on them (useId differs across the lazy-loaded panel's boundary).
  const dateId = "agenda-date";
  const professionalId = "agenda-professional";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <SubNav
            label="Visualização da agenda"
            items={AGENDA_VIEWS}
            query={agendaQuery(date, todayIso, props.professionalId)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={<ClockIcon />} onClick={props.onConfigureSchedule}>
            Configurar horários
          </Button>
          <Button variant="primary" icon={<PlusIcon />} onClick={props.onEncaixe}>
            Encaixe
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="min-w-0 basis-full text-lg font-semibold text-neutral-900 sm:basis-auto">
          {heading(view, date, props.weekRange)}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            aria-label={view === "week" ? "Semana anterior" : "Dia anterior"}
            onClick={() => props.onStep(-1)}
          >
            <ChevronLeftIcon />
          </Button>
          <label htmlFor={dateId} className="sr-only">
            Data da agenda
          </label>
          <DateField
            id={dateId}
            value={date}
            onValueChange={(nextValue) => {
              if (nextValue.length > 0) props.onDateChange(nextValue);
            }}
            className={`${CONTROL} tabular-nums`}
          />
          <Button
            variant="ghost"
            aria-label={view === "week" ? "Próxima semana" : "Próximo dia"}
            onClick={() => props.onStep(1)}
          >
            <ChevronRightIcon />
          </Button>
          <Button onClick={() => props.onDateChange(todayIso)} disabled={date === todayIso}>
            Hoje
          </Button>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={professionalId} className="sr-only">
            Filtrar por profissional
          </label>
          <select
            id={professionalId}
            value={props.professionalId}
            onChange={(event) => props.onProfessionalChange(event.target.value)}
            className={`${CONTROL} max-w-full min-w-0 sm:max-w-72`}
          >
            <option value="">Todos os profissionais</option>
            {props.professionals.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.displayName} ({prof.councilType} {prof.councilNumber})
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
