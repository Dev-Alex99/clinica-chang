import { AppLink } from "@/components/ui/app-link";
import { EmptyState } from "@/components/ui/empty-state";
import { dayViewHref, freeSlotsLabel } from "./agenda-panel-model";
import type { WeekOccupancyDto, WeekOccupancyProfessionalDto } from "./agenda-panel-model";

interface WeekViewProps {
  readonly week: WeekOccupancyDto;
  readonly todayIso: string;
}

function occupancyText(prof: WeekOccupancyProfessionalDto): string {
  const reason = prof.blockedReason;
  if (reason !== undefined && reason !== null && reason.length > 0) return `Bloqueado: ${reason}`;
  if (!prof.worksToday || prof.totalSlots === 0) return "Sem agenda";
  if (prof.freeSlots === 0) return `Lotado · ${prof.bookedSlots} de ${prof.totalSlots}`;
  return `${freeSlotsLabel(prof.freeSlots)} · ${prof.bookedSlots} de ${prof.totalSlots}`;
}

function OccupancyMeter({ prof }: { readonly prof: WeekOccupancyProfessionalDto }) {
  if (!prof.worksToday || prof.totalSlots === 0) return null;
  const percent = Math.min(100, Math.round((prof.bookedSlots / prof.totalSlots) * 100));
  return (
    <span
      aria-hidden="true"
      className="mt-1.5 block h-1 overflow-hidden rounded-full bg-neutral-100"
    >
      <span
        className={`block h-full rounded-full ${percent >= 100 ? "bg-warning-500" : "bg-primary-600"}`}
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}

/** The week at a glance: each day's occupancy per professional; a day or a name opens its grid. */
export function AgendaWeekView({ week, todayIso }: WeekViewProps) {
  if (week.days.length === 0) {
    return <EmptyState title="Nenhum dado para esta semana" />;
  }
  return (
    <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      {week.days.map((day) => {
        const isToday = day.date === todayIso;
        return (
          <li
            key={day.date}
            className={`min-w-0 rounded-lg border bg-white ${isToday ? "border-primary-600" : "border-neutral-200"}`}
          >
            <AppLink
              href={dayViewHref(day.date)}
              aria-current={isToday ? "date" : undefined}
              className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600"
            >
              <span className="tabular-nums">{day.label}</span>
              {isToday ? <span className="text-xs font-medium text-primary-700">Hoje</span> : null}
            </AppLink>
            <ul className="flex flex-col gap-1.5 p-2">
              {day.professionals.map((prof) => (
                <li key={prof.professionalId}>
                  <AppLink
                    href={dayViewHref(day.date, prof.professionalId)}
                    className="block rounded-md border border-neutral-200 px-2.5 py-2 hover:border-primary-600 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                  >
                    <span className="block truncate text-sm font-medium text-neutral-900">
                      {prof.professionalName}
                    </span>
                    <span className="block text-xs tabular-nums text-neutral-600">
                      {occupancyText(prof)}
                    </span>
                    <OccupancyMeter prof={prof} />
                  </AppLink>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
