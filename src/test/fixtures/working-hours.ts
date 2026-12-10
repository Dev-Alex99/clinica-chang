import type { AppDatabase } from "@/db";
import { professionalSchedules } from "@/db/schema";

export const EVERY_WEEKDAY = [0, 1, 2, 3, 4, 5, 6] as const;
export const MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5] as const;

export interface WorkingHoursWindow {
  /** Days of the week (0 = Sunday) on which the window applies, in America/Bahia. */
  readonly days: readonly number[];
  readonly startTime: string;
  readonly endTime: string;
  /** First calendar date (YYYY-MM-DD, America/Bahia) on which the window is in force. */
  readonly validFrom?: string;
  /** Last calendar date on which the window is in force; open-ended when omitted. */
  readonly validUntil?: string;
}

/**
 * Explicit start of validity: the column default (`CURRENT_DATE`) follows the database session's
 * time zone, which is already the next day in UTC from 21:00 in America/Bahia.
 */
const ALWAYS_VALID_FROM = "2000-01-01";

const WHOLE_CLINIC_DAY: WorkingHoursWindow = {
  days: EVERY_WEEKDAY,
  startTime: "07:00",
  endTime: "19:00",
};

/**
 * Gives each professional bookable working hours, as an admin does in "Horários". Bookings
 * without encaixe are only accepted inside these windows.
 */
export async function configureWorkingHours(
  db: AppDatabase,
  professionalIds: readonly string[],
  windows: readonly WorkingHoursWindow[] = [WHOLE_CLINIC_DAY],
): Promise<void> {
  await db.insert(professionalSchedules).values(
    professionalIds.flatMap((professionalId) =>
      windows.flatMap((window) =>
        window.days.map((dayOfWeek) => ({
          professionalId,
          dayOfWeek,
          startTime: window.startTime,
          endTime: window.endTime,
          validFrom: window.validFrom ?? ALWAYS_VALID_FROM,
          validUntil: window.validUntil ?? null,
        })),
      ),
    ),
  );
}
