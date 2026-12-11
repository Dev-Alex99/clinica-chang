import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { OBSERVATION_MINUTES } from "./immunotherapy-vocabulary";
import type { ImmunotherapyCourseStatus } from "./immunotherapy-vocabulary";

/**
 * The schedule rules of a course (spec 04, D7): the end of a dose's observation and the next
 * application date. Pending clinical validation (Dra. Adalfa).
 */

const DAY_MS = 86_400_000;

/** When the observation of a dose applied at `administeredAt` ends. */
export function observationEndsAt(administeredAt: Date): Date {
  return new Date(administeredAt.getTime() + OBSERVATION_MINUTES * 60_000);
}

function shiftIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface NextDoseInput {
  readonly status: ImmunotherapyCourseStatus;
  readonly intervalDays: number;
  /** The last dose applied in the course, or `null` before the first. */
  readonly lastDoseAt: Date | null;
}

/**
 * The next application date (`YYYY-MM-DD`, America/Bahia): the clinic day of the last dose plus the
 * course's interval. Only an ACTIVE course with a dose has one.
 */
export function nextImmunotherapyDoseDate(input: NextDoseInput): string | null {
  if (input.status !== "ACTIVE" || input.lastDoseAt === null) {
    return null;
  }
  return shiftIsoDate(formatDateInClinicTimezone(input.lastDoseAt), input.intervalDays);
}

/** Days from today (America/Bahia) until `nextDate`, at least 1: the return the close proposes. */
export function followUpDaysUntil(nextDate: string, now: Date): number {
  const today = Date.parse(`${formatDateInClinicTimezone(now)}T00:00:00.000Z`);
  const days = Math.round((Date.parse(`${nextDate}T00:00:00.000Z`) - today) / DAY_MS);
  return Math.max(1, days);
}
