import type { AppDatabase } from "@/db";
import { professionalSchedules } from "@/db/schema";

export const EVERY_WEEKDAY = [0, 1, 2, 3, 4, 5, 6] as const;
export const MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5] as const;

export interface WorkingHoursWindow {
  /** Days of the week (0 = Sunday) on which the window applies, in America/Bahia. */
  readonly days: readonly number[];
  readonly startTime: string;
  readonly endTime: string;
}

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
        })),
      ),
    ),
  );
}
