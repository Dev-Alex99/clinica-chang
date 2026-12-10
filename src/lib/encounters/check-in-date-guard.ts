import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";

/** An appointment can only be checked in on its own clinic day; otherwise reception reschedules or books a walk-in. */
export class AppointmentNotTodayError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "APPOINTMENT_NOT_TODAY" as const;
  public readonly userMessagePtBr: string;

  constructor(appointmentId: string, scheduledDate: string) {
    super(`Appointment ${appointmentId} is scheduled for ${scheduledDate}, not today`);
    this.name = "AppointmentNotTodayError";
    const [year, month, day] = scheduledDate.split("-");
    this.userMessagePtBr = `Este agendamento é para ${day}/${month}/${year}. Reagende para hoje ou registre um encaixe.`;
  }
}

/** Throws unless `scheduledStart` falls on the same `America/Bahia` calendar day as `now`. */
export function assertAppointmentIsToday(
  appointment: { readonly id: string; readonly scheduledStart: Date },
  now: Date,
): void {
  const scheduledDate = formatDateInClinicTimezone(appointment.scheduledStart);
  if (scheduledDate !== formatDateInClinicTimezone(now)) {
    throw new AppointmentNotTodayError(appointment.id, scheduledDate);
  }
}
