"use client";

import { useId } from "react";
import { ENCOUNTER_PRIORITIES } from "@/db/schema/enums";
import { ActionMenu } from "@/components/ui/action-menu";
import type { ActionMenuItem } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import {
  CalendarIcon,
  CheckIcon,
  LogInIcon,
  MessageIcon,
  UserXIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import type { AgendaActions } from "./agenda-panel-actions";
import type { AgendaAppointment } from "./agenda-panel-model";
import { APPOINTMENT_TYPE_LABELS, getDatePartBahia, PRIORITY_LABELS } from "./types";

export interface AgendaAppointmentItemProps {
  readonly appointment: AgendaAppointment;
  readonly actions: AgendaActions;
  readonly todayIso: string;
  /** In the list the row also says who sees the patient, in which specialty and room. */
  readonly showProfessional?: boolean;
}

function isPriority(value: string): value is (typeof ENCOUNTER_PRIORITIES)[number] {
  return ENCOUNTER_PRIORITIES.some((priority) => priority === value);
}

/**
 * One appointment of the agenda: time, patient, status, and one main action for its status
 * ("Confirmar" while scheduled, "Check-in" on the day once confirmed). WhatsApp, Reagendar,
 * Marcar falta and Cancelar live in "Mais ações"; the last two ask before acting.
 */
export function AgendaAppointmentItem({
  appointment,
  actions,
  todayIso,
  showProfessional = false,
}: AgendaAppointmentItemProps) {
  const priorityId = useId();
  const isOpen = appointment.status === "SCHEDULED" || appointment.status === "CONFIRMED";
  const canCheckIn =
    appointment.status === "CONFIRMED" && getDatePartBahia(appointment.scheduledStart) === todayIso;
  const isBusy = actions.busyId === appointment.id;
  const name = appointment.patientDisplayName;

  const menu: ActionMenuItem[] = [
    {
      label: "Enviar confirmação por WhatsApp",
      icon: <MessageIcon />,
      onSelect: () => actions.sendWhatsApp(appointment),
    },
    {
      label: "Reagendar",
      icon: <CalendarIcon />,
      onSelect: () => actions.reschedule(appointment),
    },
    {
      label: "Marcar falta",
      icon: <UserXIcon />,
      danger: true,
      onSelect: () => actions.markNoShow(appointment),
    },
    {
      label: "Cancelar agendamento",
      icon: <XCircleIcon />,
      danger: true,
      onSelect: () => actions.cancel(appointment),
    },
  ];

  const details = [
    `${appointment.startLabel}–${appointment.endLabel}`,
    APPOINTMENT_TYPE_LABELS[appointment.appointmentType],
    ...(showProfessional
      ? [appointment.professionalName, appointment.specialtyName, appointment.roomName ?? ""]
      : []),
  ].filter((part) => part.length > 0);

  return (
    <li
      aria-label={`${appointment.startLabel} ${name}`}
      className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-md border border-neutral-200 bg-white px-3 py-2.5"
    >
      <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold tabular-nums text-neutral-900">
        {appointment.startLabel}
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 truncate text-sm font-semibold text-neutral-900">{name}</span>
          <StatusBadge kind="appointment" status={appointment.status} />
          {appointment.isEncaixe ? (
            <span className="inline-flex items-center rounded-full border border-warning-border bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
              Encaixe
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-xs text-neutral-600">{details.join(" · ")}</p>
        {appointment.notes !== null && appointment.notes.length > 0 ? (
          <p className="mt-0.5 text-xs text-neutral-600">Obs.: {appointment.notes}</p>
        ) : null}
        {appointment.cancellationReason !== null && appointment.cancellationReason.length > 0 ? (
          <p className="mt-0.5 text-xs text-neutral-600">
            Motivo do cancelamento: {appointment.cancellationReason}
          </p>
        ) : null}
      </div>
      {isOpen ? (
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {appointment.status === "SCHEDULED" ? (
            <Button
              size="sm"
              variant="primary"
              icon={<CheckIcon />}
              loading={isBusy}
              disabled={actions.busyId !== null}
              onClick={() => actions.confirm(appointment)}
            >
              Confirmar
            </Button>
          ) : null}
          {canCheckIn ? (
            <>
              <label htmlFor={priorityId} className="sr-only">
                Prioridade de check-in de {name}
              </label>
              <select
                id={priorityId}
                value={actions.priorityOf(appointment.id)}
                onChange={(event) => {
                  const next = event.target.value;
                  if (isPriority(next)) actions.setPriority(appointment.id, next);
                }}
                className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-sm text-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
              >
                {ENCOUNTER_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {PRIORITY_LABELS[priority]}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="primary"
                icon={<LogInIcon />}
                loading={isBusy}
                disabled={actions.busyId !== null}
                onClick={() => actions.checkIn(appointment)}
              >
                Check-in
              </Button>
            </>
          ) : null}
          <ActionMenu label={`Mais ações para ${name}`} items={menu} />
        </div>
      ) : null}
    </li>
  );
}
