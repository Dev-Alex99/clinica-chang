import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { psychologyRecords } from "@/db/schema";
import type { AppTransaction } from "@/lib/audit/audit-service";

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
 * has signed a record for it. Runs inside that psychologist's RLS scope, in its own
 * transaction, and returns nothing but a boolean.
 */
export async function hasSignedPsychologyRecordForEncounter(
  params: { readonly encounterId: string; readonly psychologistId: string },
  db: AppDatabase = getDb(),
): Promise<boolean> {
  return withPsychologistScope(db, params.psychologistId, async (tx) => {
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
    return signed !== undefined;
  });
}
