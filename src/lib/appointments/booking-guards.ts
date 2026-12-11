import { and, eq, gt, gte, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { appointments, professionalSchedules, scheduleBlocks } from "@/db/schema";
import type { AppointmentStatus } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { timeStringToMinutes } from "@/lib/schedules/schedule-service";
import { scheduleInForceOn } from "@/lib/schedules/schedule-validity";
import { AppointmentValidationError, ScheduleConflictError } from "./appointment-errors";

const BAHIA_TIMEZONE = "America/Bahia";
const MINUTES_PER_DAY = 24 * 60;
const INACTIVE_STATUSES: AppointmentStatus[] = ["CANCELLED", "NO_SHOW"];

interface BahiaMoment {
  readonly date: string;
  readonly minutes: number;
}

function toBahiaMoment(instant: Date): BahiaMoment {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BAHIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    minutes: Number(read("hour")) * 60 + Number(read("minute")),
  };
}

/** Returns the reason of a holiday/unavailability block overlapping the interval, if any. */
async function findBlockingReason(
  tx: TenantTx,
  professionalId: string,
  start: Date,
  end: Date,
): Promise<string | null> {
  const from = toBahiaMoment(start);
  const to = toBahiaMoment(end);

  const blocks = await tx
    .select({
      reason: scheduleBlocks.reason,
      startTime: scheduleBlocks.startTime,
      endTime: scheduleBlocks.endTime,
    })
    .from(scheduleBlocks)
    .where(
      and(
        or(
          isNull(scheduleBlocks.professionalId),
          eq(scheduleBlocks.professionalId, professionalId),
        ),
        lte(scheduleBlocks.startDate, to.date),
        gte(scheduleBlocks.endDate, from.date),
      ),
    );

  const endMinutes = to.date === from.date ? to.minutes : MINUTES_PER_DAY;
  const hit = blocks.find(
    (block) =>
      block.startTime === null ||
      block.endTime === null ||
      (timeStringToMinutes(block.startTime) < endMinutes &&
        timeStringToMinutes(block.endTime) > from.minutes),
  );

  return hit?.reason ?? null;
}

/**
 * Returns the id of another professional's active appointment already occupying the room,
 * serialized per room. The professional's own appointments are the overlap rule's concern.
 */
async function findRoomConflict(
  tx: TenantTx,
  slot: BookingSlot & { readonly roomId: string },
): Promise<string | null> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`room:${slot.roomId}`}, 0))`,
  );

  const [row] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.roomId, slot.roomId),
        ne(appointments.professionalId, slot.professionalId),
        slot.excludeAppointmentId === undefined
          ? undefined
          : ne(appointments.id, slot.excludeAppointmentId),
        notInArray(appointments.status, INACTIVE_STATUSES),
        lt(appointments.scheduledStart, slot.end),
        gt(appointments.scheduledEnd, slot.start),
      ),
    )
    .limit(1);

  return row?.id ?? null;
}

export interface BookingSlot {
  readonly professionalId: string;
  readonly roomId: string | null;
  readonly start: Date;
  readonly end: Date;
  /** The appointment being rescheduled, which never conflicts with itself. */
  readonly excludeAppointmentId?: string;
  /** Encaixe: waives only the professional's own overlap and working-hours rules. */
  readonly allowOverlap: boolean;
}

/**
 * Enforces the booking rules for an active appointment slot, serialized per professional.
 * Calendar blocks and rooms taken by another professional always refuse the slot; encaixe only
 * waives the professional's own overlapping appointments and working hours.
 */
export async function assertSlotBookable(tx: TenantTx, slot: BookingSlot): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${slot.professionalId}, 0))`);

  const reason = await findBlockingReason(tx, slot.professionalId, slot.start, slot.end);
  if (reason !== null) {
    throw new AppointmentValidationError(
      "Requested slot falls inside a calendar block",
      `Horário bloqueado na agenda: ${reason}.`,
    );
  }

  if (slot.roomId !== null) {
    const conflictingId = await findRoomConflict(tx, { ...slot, roomId: slot.roomId });
    if (conflictingId !== null) {
      throw new AppointmentValidationError(
        "Room already booked for the requested slot",
        "O consultório já está reservado neste horário. Escolha outra sala.",
      );
    }
  }

  if (slot.allowOverlap) {
    return;
  }

  const [overlapping] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.professionalId, slot.professionalId),
        slot.excludeAppointmentId === undefined
          ? undefined
          : ne(appointments.id, slot.excludeAppointmentId),
        notInArray(appointments.status, INACTIVE_STATUSES),
        lt(appointments.scheduledStart, slot.end),
        gt(appointments.scheduledEnd, slot.start),
      ),
    )
    .limit(1);

  if (overlapping !== undefined) {
    throw new ScheduleConflictError({ conflictingAppointmentId: overlapping.id });
  }

  if (!(await isWithinWorkingHours(tx, slot))) {
    throw new AppointmentValidationError(
      "Requested slot is outside the professional's configured working hours",
      "Fora do horário de atendimento do profissional. Use encaixe para agendar mesmo assim.",
    );
  }
}

/**
 * True when the slot fits entirely inside one active working window the professional has for
 * that weekday in America/Bahia and that is in force on that date. A professional without
 * configured hours has no availability.
 */
async function isWithinWorkingHours(tx: TenantTx, slot: BookingSlot): Promise<boolean> {
  const from = toBahiaMoment(slot.start);
  const to = toBahiaMoment(slot.end);
  if (from.date !== to.date) {
    return false;
  }

  const windows = await tx
    .select({
      startTime: professionalSchedules.startTime,
      endTime: professionalSchedules.endTime,
    })
    .from(professionalSchedules)
    .where(
      and(
        eq(professionalSchedules.professionalId, slot.professionalId),
        eq(professionalSchedules.dayOfWeek, new Date(`${from.date}T12:00:00Z`).getUTCDay()),
        eq(professionalSchedules.isActive, true),
        scheduleInForceOn(from.date),
      ),
    );

  return windows.some(
    (window) =>
      timeStringToMinutes(window.startTime) <= from.minutes &&
      timeStringToMinutes(window.endTime) >= to.minutes,
  );
}
