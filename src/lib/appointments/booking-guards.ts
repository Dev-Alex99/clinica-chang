import { and, eq, gt, gte, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { appointments, scheduleBlocks } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { timeStringToMinutes } from "@/lib/schedules/schedule-service";

const BAHIA_TIMEZONE = "America/Bahia";
const MINUTES_PER_DAY = 24 * 60;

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
export async function findBlockingReason(
  tx: DbOrTx,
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
        or(isNull(scheduleBlocks.professionalId), eq(scheduleBlocks.professionalId, professionalId)),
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

/** Returns the id of an active appointment already occupying the room, serialized per room. */
export async function findRoomConflict(
  tx: DbOrTx,
  roomId: string,
  start: Date,
  end: Date,
  excludeAppointmentId?: string,
): Promise<string | null> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`room:${roomId}`}, 0))`);

  const [row] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.roomId, roomId),
        excludeAppointmentId === undefined ? undefined : ne(appointments.id, excludeAppointmentId),
        notInArray(appointments.status, ["CANCELLED", "NO_SHOW"]),
        lt(appointments.scheduledStart, end),
        gt(appointments.scheduledEnd, start),
      ),
    )
    .limit(1);

  return row?.id ?? null;
}
