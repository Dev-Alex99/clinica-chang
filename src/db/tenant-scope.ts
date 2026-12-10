import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AppTransaction } from "@/lib/audit/audit-service";
import { parseClinicId } from "./clinic-id";
import type { ClinicId } from "./clinic-id";
import { getDb } from "./index";
import type { AppDatabase } from "./index";

export type { ClinicId } from "./clinic-id";
export { isClinicId, LEGACY_CLINIC_ID, parseClinicId } from "./clinic-id";

/** A transaction opened by a {@link TenantScope}: PostgreSQL RLS confines it to one clinic. */
export type TenantTx = AppTransaction & { readonly __tenant: ClinicId };

/** The only way business code reaches clinic tables (spec 02, D4). */
export interface TenantScope {
  readonly clinicId: ClinicId;
  /** Opens a transaction with app.clinic_id set locally; nested work reuses `tx`. */
  run<T>(operation: (tx: TenantTx) => Promise<T>): Promise<T>;
}

/**
 * Scope of one clinic. Each `run` is its own transaction with `app.clinic_id` set with
 * `set_config(..., true)`, so the setting ends with the transaction and never leaks to the next
 * request that reuses the pooled connection.
 */
export function createTenantScope(clinicId: ClinicId, database: AppDatabase = getDb()): TenantScope {
  return {
    clinicId,
    run(operation) {
      return database.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.clinic_id', ${clinicId}, true)`);
        return operation(Object.assign(tx, { __tenant: clinicId }));
      });
    },
  };
}

/**
 * `SECURITY DEFINER` locators of the public token routes (spec 02, D10). Each maps a token hash (or
 * code) to the id of the clinic that issued it, and only while that clinic is `ACTIVE`; it never
 * returns row data. A new public route adds its locator here and in a migration.
 */
const CLINIC_LOCATORS = {
  onboardingToken: sql.identifier("locate_clinic_by_onboarding_token"),
  consentToken: sql.identifier("locate_clinic_by_consent_token"),
} as const;

export type ClinicLocator = keyof typeof CLINIC_LOCATORS;

const locatedClinicSchema = z.object({ clinic_id: z.string().nullable() });

/**
 * Scope of the clinic that issued a public token, for routes that run before any session or
 * clinic is known (pre-cadastro, TCLE). `null` when the token is unknown or its clinic is not
 * active; callers answer that with the same 404 as an invalid token. The work then runs in the
 * returned scope, under RLS, like any other request.
 */
export async function locateTenantScope(
  locator: ClinicLocator,
  key: string,
  database: AppDatabase = getDb(),
): Promise<TenantScope | null> {
  const result = await database.execute(sql`SELECT ${CLINIC_LOCATORS[locator]}(${key}) AS clinic_id`);
  const { clinic_id: clinicId } = locatedClinicSchema.parse(result.rows[0]);
  return clinicId === null ? null : createTenantScope(parseClinicId(clinicId), database);
}
