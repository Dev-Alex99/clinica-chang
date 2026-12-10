import type { AppointmentStatus } from "@/db/schema";

/**
 * Who asks for an appointment status change.
 *
 * - `MANUAL`: reception through the appointments API.
 * - `ENCOUNTER_SYNC`: the encounter service, closing the appointment of a checked-in patient
 *   when the encounter ends. Never reachable from the appointments API.
 */
export type AppointmentTransitionSource = "MANUAL" | "ENCOUNTER_SYNC";

type AppointmentTransitionTable = Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
>;

const APPOINTMENT_TRANSITIONS: Readonly<
  Record<AppointmentTransitionSource, AppointmentTransitionTable>
> = {
  MANUAL: {
    SCHEDULED: ["CONFIRMED", "CANCELLED", "NO_SHOW"],
    CONFIRMED: ["CANCELLED", "NO_SHOW"],
    CHECKED_IN: [],
    CANCELLED: [],
    NO_SHOW: [],
    COMPLETED: [],
  },
  ENCOUNTER_SYNC: {
    SCHEDULED: [],
    CONFIRMED: [],
    CHECKED_IN: ["COMPLETED", "CANCELLED", "NO_SHOW"],
    CANCELLED: [],
    NO_SHOW: [],
    COMPLETED: [],
  },
};

/**
 * Typed 409 Conflict error raised when an appointment status transition or mutation
 * is not permitted by the appointment state machine.
 */
export class InvalidAppointmentTransitionError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "INVALID_APPOINTMENT_TRANSITION" as const;
  public readonly fromStatus: AppointmentStatus;
  public readonly toStatus: AppointmentStatus;
  public readonly userMessagePtBr: string;

  constructor(params: {
    fromStatus: AppointmentStatus;
    toStatus: AppointmentStatus;
    message?: string;
    userMessagePtBr?: string;
  }) {
    super(
      params.message ??
        `Invalid appointment status transition from ${params.fromStatus} to ${params.toStatus}`,
    );
    this.name = "InvalidAppointmentTransitionError";
    this.fromStatus = params.fromStatus;
    this.toStatus = params.toStatus;
    this.userMessagePtBr =
      params.userMessagePtBr ??
      "Transição de status não permitida para este agendamento.";
  }
}

export function assertValidAppointmentTransition(
  fromStatus: AppointmentStatus,
  toStatus: AppointmentStatus,
  source: AppointmentTransitionSource = "MANUAL",
): void {
  if (fromStatus === toStatus) {
    return;
  }

  const allowedTargets = APPOINTMENT_TRANSITIONS[source][fromStatus];
  if (!allowedTargets.includes(toStatus)) {
    throw new InvalidAppointmentTransitionError({
      fromStatus,
      toStatus,
    });
  }
}
