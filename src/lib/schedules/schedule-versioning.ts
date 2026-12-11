import { and, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { lockProfessionalSchedule } from "@/db/row-locks";
import { professionalSchedules } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";

/** One weekly working window as the schedule editor saves it. Times are `HH:MM`. */
export interface WeeklyWindow {
  readonly dayOfWeek: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly slotDurationMin: number;
  readonly roomId: string | null;
  readonly specialtyId: string | null;
}

/** Outcome of saving a new version of a professional's working hours. */
export interface ScheduleVersionChange {
  readonly closed: number;
  readonly removed: number;
  readonly added: number;
}

/** The calendar date (YYYY-MM-DD) before `date`. */
export function dayBefore(date: string): string {
  const previous = new Date(`${date}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

function windowKey(window: WeeklyWindow): string {
  return [
    window.dayOfWeek,
    window.startTime.slice(0, 5),
    window.endTime.slice(0, 5),
    window.slotDurationMin,
    window.roomId ?? "",
    window.specialtyId ?? "",
  ].join("|");
}

/**
 * Makes `desired` the professional's working hours from `today` (America/Bahia) on, without
 * rewriting the past: a window in force before today and no longer wanted is closed on the
 * day before, so past days keep the hours they had. A window that only started today, or that
 * would only start later, never governed a past day and is removed. A window that is already in
 * force and still wanted is kept as is, so saving unchanged hours creates no new version.
 */
export async function saveScheduleVersion(
  tx: TenantTx,
  professionalId: string,
  desired: readonly WeeklyWindow[],
  today: string,
): Promise<ScheduleVersionChange> {
  // Two saves for one professional would both read the same windows and both add the new ones.
  await lockProfessionalSchedule(tx, professionalId);
  const current = await tx
    .select({
      id: professionalSchedules.id,
      dayOfWeek: professionalSchedules.dayOfWeek,
      startTime: professionalSchedules.startTime,
      endTime: professionalSchedules.endTime,
      slotDurationMin: professionalSchedules.slotDurationMin,
      roomId: professionalSchedules.roomId,
      specialtyId: professionalSchedules.specialtyId,
      validFrom: professionalSchedules.validFrom,
    })
    .from(professionalSchedules)
    .where(
      and(
        eq(professionalSchedules.professionalId, professionalId),
        eq(professionalSchedules.isActive, true),
        or(isNull(professionalSchedules.validUntil), gte(professionalSchedules.validUntil, today)),
      ),
    );

  const toAdd = [...desired];
  const toClose: string[] = [];
  const toRemove: string[] = [];
  for (const row of current) {
    const inForceToday = row.validFrom <= today;
    const wanted = inForceToday
      ? toAdd.findIndex((window) => windowKey(window) === windowKey(row))
      : -1;
    if (wanted >= 0) {
      toAdd.splice(wanted, 1);
    } else if (row.validFrom < today) {
      toClose.push(row.id);
    } else {
      toRemove.push(row.id);
    }
  }

  if (toClose.length > 0) {
    await tx
      .update(professionalSchedules)
      .set({ validUntil: dayBefore(today) })
      .where(inArray(professionalSchedules.id, toClose));
  }
  if (toRemove.length > 0) {
    await tx.delete(professionalSchedules).where(inArray(professionalSchedules.id, toRemove));
  }
  if (toAdd.length > 0) {
    await tx.insert(professionalSchedules).values(
      toAdd.map((window) => ({
        id: generateUuidV7(),
        professionalId,
        dayOfWeek: window.dayOfWeek,
        startTime: window.startTime,
        endTime: window.endTime,
        slotDurationMin: window.slotDurationMin,
        roomId: window.roomId,
        specialtyId: window.specialtyId,
        // Explicit: the column default follows the database session's (UTC) date.
        validFrom: today,
        isActive: true,
      })),
    );
  }

  return { closed: toClose.length, removed: toRemove.length, added: toAdd.length };
}

/**
 * Takes one weekly window out of the professional's hours from `today` on. A window that governed
 * past days is closed on the day before, so those days keep it; one that only starts today or
 * later is removed. Returns the row, or `undefined` when no current or upcoming window has `id`.
 * Takes the professional's schedule lock first, so it never interleaves with `saveScheduleVersion`.
 */
export async function retireScheduleWindow(
  tx: TenantTx,
  id: string,
  today: string,
): Promise<typeof professionalSchedules.$inferSelect | undefined> {
  const [owner] = await tx
    .select({ professionalId: professionalSchedules.professionalId })
    .from(professionalSchedules)
    .where(eq(professionalSchedules.id, id));
  if (owner === undefined) {
    return undefined;
  }
  await lockProfessionalSchedule(tx, owner.professionalId);
  const notEnded = and(
    eq(professionalSchedules.id, id),
    or(isNull(professionalSchedules.validUntil), gte(professionalSchedules.validUntil, today)),
  );
  const [closed] = await tx
    .update(professionalSchedules)
    .set({ validUntil: dayBefore(today) })
    .where(and(notEnded, lt(professionalSchedules.validFrom, today)))
    .returning();
  if (closed !== undefined) {
    return closed;
  }
  const [removed] = await tx.delete(professionalSchedules).where(notEnded).returning();
  return removed;
}
