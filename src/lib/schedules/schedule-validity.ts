import { and, gte, isNull, lte, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { professionalSchedules } from "@/db/schema";

/** Validity period of a weekly working window, as calendar dates (YYYY-MM-DD) in America/Bahia. */
export interface ScheduleValidity {
  readonly validFrom: string;
  /** Last day the window is in force (inclusive); `null` when open-ended. */
  readonly validUntil: string | null;
}

/**
 * True when the window is in force on `date` (YYYY-MM-DD, America/Bahia). Outside its validity
 * a window counts as not configured.
 */
export function isScheduleInForceOn(window: ScheduleValidity, date: string): boolean {
  return window.validFrom <= date && (window.validUntil === null || window.validUntil >= date);
}

/** SQL counterpart of {@link isScheduleInForceOn} for `professional_schedules` queries. */
export function scheduleInForceOn(date: string): SQL | undefined {
  return and(
    lte(professionalSchedules.validFrom, date),
    or(isNull(professionalSchedules.validUntil), gte(professionalSchedules.validUntil, date)),
  );
}
