import { sql } from "drizzle-orm";
import type { TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";

/**
 * Serializes the clinic's check-ins of one day (America/Bahia) until the transaction ends: the
 * ticket numbering counts the day's encounters, and the walk-in duplicate check reads them, under
 * this lock. Each clinic numbers its own queue, so the key carries the clinic.
 */
export async function lockDailyQueue(tx: TenantTx, now: Date): Promise<void> {
  const day = formatDateInClinicTimezone(now);
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`queue:${tx.__tenant}:${day}`}, 0))`,
  );
}
