import { and, eq, sql } from "drizzle-orm";
import { psychologyRecords } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import type { DbOrTx } from "@/lib/audit/audit-service";

/**
 * Narrows a clinic transaction to one psychologist: sets `app.psychologist_id` for the rest of
 * `tx`, which already carries `app.clinic_id`. PostgreSQL then shows a psychology row only when
 * both match: the restrictive clinic policy AND the permissive owner policy (spec 02, D13).
 */
export async function withPsychologistScope<T>(
  tx: TenantTx,
  psychologistId: string,
  operation: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  await tx.execute(sql`SELECT set_config('app.psychologist_id', ${psychologistId}, true)`);
  return operation(tx);
}

/** Opens a transaction of the clinic `scope` narrowed to one psychologist ({@link withPsychologistScope}). */
export function runAsPsychologist<T>(
  scope: TenantScope,
  psychologistId: string,
  operation: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  return scope.run((tx) => withPsychologistScope(tx, psychologistId, operation));
}

/**
 * The only psychology fact other modules may learn: whether the encounter's psychologist
 * has signed a record for it. Returns nothing but a boolean.
 *
 * Runs on the caller's transaction as a savepoint, so a caller never waits for a second pooled
 * connection, and inherits the caller's `app.clinic_id`: from a TenantTx the answer is clinic
 * AND psychologist. The psychologist's RLS scope is set only for this query and the previous
 * scope is restored before the savepoint is released; on an error the savepoint rollback
 * undoes it.
 */
export async function hasSignedPsychologyRecordForEncounter(
  params: { readonly encounterId: string; readonly psychologistId: string },
  dbOrTx: DbOrTx,
): Promise<boolean> {
  return dbOrTx.transaction(async (tx) => {
    const previous = await tx.execute<{ scope: string | null }>(
      sql`SELECT current_setting('app.psychologist_id', true) AS scope`,
    );
    await tx.execute(sql`SELECT set_config('app.psychologist_id', ${params.psychologistId}, true)`);
    const [signed] = await tx
      .select({ id: psychologyRecords.id })
      .from(psychologyRecords)
      .where(
        and(
          eq(psychologyRecords.encounterId, params.encounterId),
          eq(psychologyRecords.status, "SIGNED"),
        ),
      )
      .limit(1);
    await tx.execute(
      sql`SELECT set_config('app.psychologist_id', ${previous.rows[0]?.scope ?? ""}, true)`,
    );
    return signed !== undefined;
  });
}
