import { EmptyState } from "@/components/ui/empty-state";
import type { AgendaActions } from "./agenda-panel-actions";
import { AgendaAppointmentItem } from "./agenda-panel-appointment";
import { formatTimeBahia } from "./types";
import type { AppointmentListItemDto } from "./types";

interface ListViewProps {
  readonly appointments: readonly AppointmentListItemDto[];
  readonly todayIso: string;
  readonly actions: AgendaActions;
}

/** Every appointment of the day in time order, with who, where and the same actions as the grid. */
export function AgendaListView({ appointments, todayIso, actions }: ListViewProps) {
  if (appointments.length === 0) {
    return (
      <EmptyState
        title="Nenhum agendamento nesta data"
        description="Agende em um horário livre da visão Dia ou use “Encaixe”."
      />
    );
  }
  return (
    <ul aria-label="Agendamentos do dia" className="flex flex-col gap-2">
      {appointments.map((appointment) => (
        <AgendaAppointmentItem
          key={appointment.id}
          appointment={{
            ...appointment,
            startLabel: formatTimeBahia(appointment.scheduledStart),
            endLabel: formatTimeBahia(appointment.scheduledEnd),
            isEncaixe: appointment.isWalkIn,
          }}
          actions={actions}
          todayIso={todayIso}
          showProfessional
        />
      ))}
    </ul>
  );
}
