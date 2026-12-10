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
 * Token locators (spec 02, D10): SECURITY DEFINER functions that map a public token to the
 * `clinic_id` that owns it, only while that clinic is ACTIVE, and expose nothing else.
 */
export const CLINIC_LOCATORS = {
  /** `document_share_links.token_hash` (sha-256 hex of the shared link token). */
  shareToken: "locate_clinic_by_share_token",
  /** `clinical_documents.verification_code` as printed on the PDF. */
  verificationCode: "locate_clinic_by_verification_code",
} as const;

export type ClinicLocator = keyof typeof CLINIC_LOCATORS;

const locatedClinicSchema = z.object({ clinic_id: z.string().nullable() });

/**
 * Finds the clinic of a public token and returns its scope, or `null` for an unknown token or a
 * clinic that is not ACTIVE. Runs before any clinic is known, so it is the one unscoped read of
 * a public route; everything after it reads under the clinic's RLS.
 */
export async function locateTenantScope(
  locator: ClinicLocator,
  key: string,
  database: AppDatabase = getDb(),
): Promise<TenantScope | null> {
  const functionName = sql.identifier(CLINIC_LOCATORS[locator]);
  const result = await database.execute(sql`SELECT ${functionName}(${key}) AS clinic_id`);
  const [row] = z.array(locatedClinicSchema).parse(result.rows);
  const clinicId = row?.clinic_id ?? null;
  return clinicId === null ? null : createTenantScope(parseClinicId(clinicId), database);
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
