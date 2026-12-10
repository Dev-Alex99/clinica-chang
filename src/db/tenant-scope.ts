import { sql } from "drizzle-orm";
import type { AppTransaction } from "@/lib/audit/audit-service";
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
