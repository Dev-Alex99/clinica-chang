"use client";

import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CalendarOffIcon, ClockIcon, PlusIcon } from "@/components/ui/icons";
import type { AgendaActions } from "./agenda-panel-actions";
import { AgendaAppointmentItem } from "./agenda-panel-appointment";
import { fromSlotAppointment, freeSlotsLabel, groupDayRows } from "./agenda-panel-model";
import type { BookingRequest, DaySlotsGridDto, ProfessionalDayGridDto } from "./agenda-panel-model";

interface DayViewProps {
  readonly grid: DaySlotsGridDto;
  readonly date: string;
  readonly todayIso: string;
  readonly actions: AgendaActions;
  readonly onBook: (request: BookingRequest) => void;
  readonly onConfigureSchedule: (professionalId: string) => void;
}

function encaixeRequest(prof: ProfessionalDayGridDto, date: string): BookingRequest {
  return {
    date,
    isWalkIn: true,
    professionalId: prof.professionalId,
    specialtyId: prof.defaultSpecialtyId,
    roomId: prof.defaultRoomId,
  };
}

function ProfessionalMenu({
  prof,
  date,
  onBook,
  onConfigureSchedule,
}: Omit<DayViewProps, "grid" | "todayIso" | "actions"> & {
  readonly prof: ProfessionalDayGridDto;
}) {
  return (
    <ActionMenu
      label={`Mais ações para ${prof.professionalName}`}
      items={[
        {
          label: "Encaixe",
          icon: <PlusIcon />,
          onSelect: () => onBook(encaixeRequest(prof, date)),
        },
        {
          label: "Configurar horários",
          icon: <ClockIcon />,
          onSelect: () => onConfigureSchedule(prof.professionalId),
        },
      ]}
    />
  );
}

function OccupancyBar({ prof }: { readonly prof: ProfessionalDayGridDto }) {
  const percent =
    prof.totalSlots > 0 ? Math.min(100, Math.round((prof.bookedSlots / prof.totalSlots) * 100)) : 0;
  return (
    <div className="mt-2">
      <p className="flex flex-wrap justify-between gap-x-3 text-xs tabular-nums text-neutral-600">
        <span>
          {prof.bookedSlots} de {prof.totalSlots} ocupados
        </span>
        <span className="font-medium text-neutral-800">
          {prof.freeSlots === 0 ? "Agenda lotada" : freeSlotsLabel(prof.freeSlots)}
        </span>
      </p>
      <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-100">
        <div
          className={`h-full rounded-full ${percent >= 100 ? "bg-warning-500" : "bg-primary-600"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ProfessionalColumn({
  prof,
  date,
  todayIso,
  actions,
  onBook,
  onConfigureSchedule,
}: Omit<DayViewProps, "grid"> & { readonly prof: ProfessionalDayGridDto }) {
  const rows = groupDayRows(prof.slots);
  return (
    <section
      aria-label={`Grade de ${prof.professionalName}`}
      data-focus-return={`agenda-${prof.professionalId}`}
      className="min-w-0 rounded-lg border border-neutral-200 bg-white"
    >
      <header className="border-b border-neutral-200 px-4 py-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-neutral-900">{prof.professionalName}</h3>
            <p className="text-xs text-neutral-600">
              {[prof.defaultSpecialtyName, prof.councilLabel, prof.defaultRoomName]
                .filter((part) => part !== null && part.length > 0)
                .join(" · ")}
            </p>
          </div>
          <ProfessionalMenu
            prof={prof}
            date={date}
            onBook={onBook}
            onConfigureSchedule={onConfigureSchedule}
          />
        </div>
        <OccupancyBar prof={prof} />
      </header>
      <ul className="flex flex-col gap-2 p-3">
        {rows.map((row) => {
          if (row.kind === "free") {
            return (
              <li
                key={row.key}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed border-neutral-300 bg-neutral-50 px-3 py-1.5"
              >
                <span className="min-w-0 flex-1 text-sm tabular-nums text-neutral-700">
                  {`${row.start}–${row.end} · ${freeSlotsLabel(row.times.length)}`}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<PlusIcon />}
                  aria-label={`Agendar entre ${row.start} e ${row.end}`}
                  onClick={() =>
                    onBook({
                      date,
                      isWalkIn: false,
                      professionalId: prof.professionalId,
                      specialtyId: prof.defaultSpecialtyId,
                      roomId: row.roomId ?? prof.defaultRoomId,
                      freeTimes: row.times,
                    })
                  }
                >
                  Agendar
                </Button>
              </li>
            );
          }
          if (row.kind === "blocked") {
            return (
              <li
                key={row.key}
                className="flex items-center gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-text"
              >
                <CalendarOffIcon />
                <span className="tabular-nums">{`${row.start}–${row.end}`}</span>
                <span className="min-w-0 truncate">Bloqueado: {row.reason}</span>
              </li>
            );
          }
          return row.slot.appointments.map((appointment) => (
            <AgendaAppointmentItem
              key={appointment.id}
              appointment={fromSlotAppointment(appointment, prof.professionalName)}
              actions={actions}
              todayIso={todayIso}
            />
          ));
        })}
      </ul>
      {prof.offGridAppointments.length > 0 ? (
        <OffGrid prof={prof} actions={actions} todayIso={todayIso} />
      ) : null}
    </section>
  );
}

function OffGrid({
  prof,
  actions,
  todayIso,
}: {
  readonly prof: ProfessionalDayGridDto;
  readonly actions: AgendaActions;
  readonly todayIso: string;
}) {
  return (
    <div className="border-t border-neutral-200 px-3 pt-2 pb-3">
      <p className="mb-2 text-xs font-medium text-neutral-600">
        Encaixes fora da grade ({prof.offGridAppointments.length})
      </p>
      <ul className="flex flex-col gap-2">
        {prof.offGridAppointments.map((appointment) => (
          <AgendaAppointmentItem
            key={appointment.id}
            appointment={fromSlotAppointment(appointment, prof.professionalName)}
            actions={actions}
            todayIso={todayIso}
          />
        ))}
      </ul>
    </div>
  );
}

function offDutyLabel(prof: ProfessionalDayGridDto): string {
  const reason = prof.blockedReason;
  if (reason !== undefined && reason !== null && reason.length > 0) return `Bloqueado: ${reason}`;
  return prof.hasConfiguredSchedule ? "Não atende neste dia" : "Agenda não configurada";
}

/** The day: one column per professional at work (stacked on narrow screens), then the rest. */
export function AgendaDayView(props: DayViewProps) {
  const { grid, todayIso, actions } = props;
  const working = grid.professionals.filter((prof) => prof.worksToday);
  const offDuty = grid.professionals.filter((prof) => !prof.worksToday);

  if (grid.professionals.length === 0) {
    return (
      <EmptyState
        title="Nenhum profissional nesta visualização"
        description="Verifique o filtro de profissional ou configure os horários de atendimento."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {working.length > 0 ? (
        <div
          className={
            working.length === 1
              ? "max-w-3xl"
              : "grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3"
          }
        >
          {working.map((prof) => (
            <ProfessionalColumn key={prof.professionalId} {...props} prof={prof} />
          ))}
        </div>
      ) : null}

      {offDuty.length > 0 ? (
        <ul aria-label="Sem atendimento neste dia" className="flex flex-col gap-2">
          {offDuty.map((prof) => (
            <li
              key={prof.professionalId}
              className="rounded-lg border border-neutral-200 bg-white px-4 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm font-semibold text-neutral-900">
                  {prof.professionalName}
                </span>
                <span className="min-w-0 flex-1 text-sm text-neutral-600">
                  {offDutyLabel(prof)}
                </span>
                <ProfessionalMenu
                  prof={prof}
                  date={props.date}
                  onBook={props.onBook}
                  onConfigureSchedule={props.onConfigureSchedule}
                />
              </div>
              {prof.offGridAppointments.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {prof.offGridAppointments.map((appointment) => (
                    <AgendaAppointmentItem
                      key={appointment.id}
                      appointment={fromSlotAppointment(appointment, prof.professionalName)}
                      actions={actions}
                      todayIso={todayIso}
                    />
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
