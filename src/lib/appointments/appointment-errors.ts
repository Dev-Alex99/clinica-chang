/**
 * Typed 409 Conflict error raised when a professional already has an overlapping
 * active appointment and `allowOverlap` (`encaixe`) is not enabled, or on version conflict.
 */
export class ScheduleConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "SCHEDULE_CONFLICT" as const;
  public readonly userMessagePtBr: string;
  public readonly conflictingAppointmentId: string | null;

  constructor(params?: {
    message?: string;
    userMessagePtBr?: string;
    conflictingAppointmentId?: string | null;
  }) {
    super(
      params?.message ??
        "Professional already has an overlapping appointment in the requested time range",
    );
    this.name = "ScheduleConflictError";
    this.userMessagePtBr =
      params?.userMessagePtBr ??
      "Já existe um agendamento ativo para este profissional neste horário. Utilize a opção de encaixe para confirmar.";
    this.conflictingAppointmentId = params?.conflictingAppointmentId ?? null;
  }
}

/**
 * Typed 404 Not Found error raised when an appointment ID does not exist.
 */
export class AppointmentNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "APPOINTMENT_NOT_FOUND" as const;
  public readonly appointmentId: string;
  public readonly userMessagePtBr: string;

  constructor(appointmentId: string) {
    super(`Appointment ${appointmentId} not found`);
    this.name = "AppointmentNotFoundError";
    this.appointmentId = appointmentId;
    this.userMessagePtBr = "Agendamento não encontrado.";
  }
}

/**
 * Typed 422 Unprocessable Entity error for domain-level appointment validation failures.
 */
export class AppointmentValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "AppointmentValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
