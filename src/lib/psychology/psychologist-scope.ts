import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { psychologyRecords } from "@/db/schema";
import type { AppTransaction, DbOrTx } from "@/lib/audit/audit-service";

/**
 * Runs `operation` in a transaction scoped to one psychologist. PostgreSQL Row-Level
 * Security hides every psychology row outside this scope from the application role.
 */
export async function withPsychologistScope<T>(
  db: AppDatabase,
  psychologistId: string,
  operation: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.psychologist_id', ${psychologistId}, true)`);
    return operation(tx);
  });
}

/**
 * The only psychology fact other modules may learn: whether the encounter's psychologist
 * has signed a record for it. Returns nothing but a boolean.
 *
 * Runs on the caller's connection: inside `dbOrTx`'s transaction as a savepoint (or in a new
 * transaction on the pool), so a caller holding a transaction never waits for a second pooled
 * connection. The psychologist's RLS scope is set only for this query and the previous scope
 * is restored before the savepoint is released; on an error the savepoint rollback undoes it.
 */
export async function hasSignedPsychologyRecordForEncounter(
  params: { readonly encounterId: string; readonly psychologistId: string },
  dbOrTx: DbOrTx = getDb(),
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
