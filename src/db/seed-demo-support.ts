import { inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "./index";
import { lockProfessionalSchedule } from "./row-locks";
import { professionalSchedules } from "./schema";
import type { TenantTx } from "./tenant-scope";

export function requireMapId(map: ReadonlyMap<string, string>, key: string, label: string): string {
  const id = map.get(key);
  if (id === undefined) {
    throw new Error(`Missing required ${label} in seed context: ${key}`);
  }
  return id;
}

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const DEMO_WORKING_WINDOWS = [
  { startTime: "08:00", endTime: "12:00" },
  { startTime: "14:00", endTime: "18:00" },
] as const;

/**
 * The demo agenda also spans past days, and the column default (`CURRENT_DATE`, in the database
 * session's time zone) is already tomorrow in America/Bahia from 21:00 on.
 */
const DEMO_HOURS_VALID_FROM = "2000-01-01";

/**
 * Gives the demo professionals working hours (08:00–12:00 and 14:00–18:00) so their agenda has
 * bookable slots: without configured hours a professional has no availability. The demo agenda is
 * anchored on "today", so the windows cover every weekday and are in force with no end date.
 * Professionals that already have hours are left untouched, which keeps the seed idempotent.
 */
export async function seedDemoWorkingHours(
  db: TenantTx,
  professionalIds: readonly string[],
): Promise<void> {
  for (const professionalId of professionalIds) {
    await lockProfessionalSchedule(db, professionalId);
  }
  const configured = await db
    .selectDistinct({ professionalId: professionalSchedules.professionalId })
    .from(professionalSchedules)
    .where(inArray(professionalSchedules.professionalId, [...professionalIds]));
  const alreadyConfigured = new Set(configured.map((row) => row.professionalId));

  const rows = professionalIds
    .filter((professionalId) => !alreadyConfigured.has(professionalId))
    .flatMap((professionalId) =>
      ALL_WEEKDAYS.flatMap((dayOfWeek) =>
        DEMO_WORKING_WINDOWS.map((window) => ({
          professionalId,
          dayOfWeek,
          validFrom: DEMO_HOURS_VALID_FROM,
          ...window,
        })),
      ),
    );

  if (rows.length > 0) {
    await db.insert(professionalSchedules).values(rows);
  }
}

const REPORTED_TABLES = [
  "specialties",
  "rooms",
  "cid10_codes",
  "ciap2_codes",
  "users",
  "user_roles",
  "professionals",
  "professional_specialties",
  "professional_schedules",
  "patients",
  "patient_allergies",
  "patient_conditions",
  "appointments",
  "encounters",
  "clinical_records",
  "clinical_record_addendums",
  "clinical_documents",
  "psychology_records",
  "audit_logs",
] as const;

/** Prints how many rows each seeded table holds, read as the schema owner (the seed's role). */
export async function reportSeedCounts(db: AppDatabase): Promise<void> {
  const counts: Record<string, number> = {};
  for (const table of REPORTED_TABLES) {
    const result = await db.execute<{ count: string }>(
      sql`SELECT COUNT(*)::text AS count FROM ${sql.identifier(table)}`,
    );
    counts[table] = Number(result.rows[0]?.count ?? 0);
  }
  process.stdout.write(
    `Clínica Chang seed completed (env=${process.env.NODE_ENV ?? "development"}): ${JSON.stringify(counts)}\n`,
  );
}
