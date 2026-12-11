import { escapeIdentifier } from "pg";
import type { ClientBase } from "pg";
import { extractPgErrorCode } from "@/db/pg-error";
import { attempt } from "./catalog-probes";
import type { ProbeFinding } from "./catalog-probes";

const FOREIGN_KEY_VIOLATION = "23503";
/** Refusals that fire before the foreign key is checked; the probe lifts them and retries. */
const EARLIER_REFUSALS: ReadonlySet<string> = new Set(["23505", "23514"]);
const MAX_LIFTED_CONSTRAINTS = 4;

interface ClinicForeignKey {
  readonly table_name: string;
  readonly constraint_name: string;
  readonly parent_table: string;
  readonly child_columns: string[];
  readonly parent_columns: string[];
}

/** Foreign keys between two clinic tables, with their column pairs. */
async function listClinicForeignKeys(client: ClientBase): Promise<readonly ClinicForeignKey[]> {
  const result = await client.query<ClinicForeignKey>(`
    SELECT child.relname AS table_name,
           k.conname AS constraint_name,
           parent.relname AS parent_table,
           array_agg(ca.attname::text ORDER BY pair.ordinality) AS child_columns,
           array_agg(pa.attname::text ORDER BY pair.ordinality) AS parent_columns
    FROM pg_constraint k
    JOIN pg_class child ON child.oid = k.conrelid
    JOIN pg_class parent ON parent.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace
    CROSS JOIN LATERAL unnest(k.conkey, k.confkey) WITH ORDINALITY AS pair(child_attnum, parent_attnum, ordinality)
    JOIN pg_attribute ca ON ca.attrelid = k.conrelid AND ca.attnum = pair.child_attnum
    JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = pair.parent_attnum
    WHERE k.contype = 'f' AND n.nspname = 'public'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = 'clinic_id' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.confrelid AND a.attname = 'clinic_id' AND NOT a.attisdropped)
    GROUP BY child.relname, k.conname, parent.relname
    ORDER BY child.relname, k.conname`);
  return result.rows;
}

function constraintOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if ("constraint" in error && typeof error.constraint === "string") {
    return error.constraint;
  }
  return "cause" in error ? constraintOf(error.cause) : null;
}

/** Drops a unique or check constraint (or a bare unique index) of `table` inside the savepoint. */
async function liftConstraint(client: ClientBase, table: string, name: string): Promise<void> {
  const owned = await client.query(
    "SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass($1) AND conname = $2",
    [`public.${escapeIdentifier(table)}`, name],
  );
  await client.query(
    owned.rows.length > 0
      ? `ALTER TABLE ${escapeIdentifier(table)} DROP CONSTRAINT ${escapeIdentifier(name)}`
      : `DROP INDEX ${escapeIdentifier(name)}`,
  );
}

/**
 * Points one row of `child` (clinic `actor`) at a parent row of clinic `victim`. Runs as the
 * owner, without RLS and with user triggers off, and lifts the unique and check constraints that
 * PostgreSQL evaluates before foreign keys, so the outcome is the foreign key's own verdict.
 */
async function pointAcross(
  client: ClientBase,
  foreignKey: ClinicForeignKey,
  actor: string,
  victim: string,
): Promise<{ readonly accepted: boolean; readonly error: unknown }> {
  const child = escapeIdentifier(foreignKey.table_name);
  const parent = escapeIdentifier(foreignKey.parent_table);
  const assignments = foreignKey.child_columns
    .map((column, index) => ({ column, parentColumn: foreignKey.parent_columns[index] ?? column }))
    .filter((pair) => pair.column !== "clinic_id")
    .map(
      (pair) => `${escapeIdentifier(pair.column)} = target.${escapeIdentifier(pair.parentColumn)}`,
    )
    .join(", ");
  const update = `UPDATE ${child} SET ${assignments}
    FROM (SELECT * FROM ${parent} WHERE clinic_id = $2 LIMIT 1) target
    WHERE ${child}.ctid = (SELECT ctid FROM ${child} WHERE clinic_id = $1 LIMIT 1)`;

  await client.query(`ALTER TABLE ${child} DISABLE TRIGGER USER`);
  for (let lifted = 0; ; lifted += 1) {
    await client.query("SAVEPOINT reference_probe");
    try {
      const result = await client.query(update, [actor, victim]);
      await client.query("RELEASE SAVEPOINT reference_probe");
      if ((result.rowCount ?? 0) === 0) {
        throw new Error("no row of each clinic to point across");
      }
      return { accepted: true, error: null };
    } catch (error: unknown) {
      await client.query("ROLLBACK TO SAVEPOINT reference_probe");
      const blocking = constraintOf(error);
      const code = extractPgErrorCode(error);
      if (
        code === undefined ||
        !EARLIER_REFUSALS.has(code) ||
        blocking === null ||
        lifted >= MAX_LIFTED_CONSTRAINTS
      ) {
        return { accepted: false, error };
      }
      await liftConstraint(client, foreignKey.table_name, blocking);
    }
  }
}

/**
 * For every reference between clinic tables, points a row of clinic `actor` at a parent of
 * clinic `victim`. The database must refuse each one with a foreign-key violation (spec 02, D5).
 */
export async function probeCrossClinicReferences(
  client: ClientBase,
  actor: string,
  victim: string,
): Promise<ProbeFinding[]> {
  const findings: ProbeFinding[] = [];
  for (const foreignKey of await listClinicForeignKeys(client)) {
    if (foreignKey.child_columns.every((column) => column === "clinic_id")) {
      continue;
    }
    const outcome = await attempt(client, () => pointAcross(client, foreignKey, actor, victim));
    const label = `${foreignKey.constraint_name} to ${foreignKey.parent_table}`;
    const verdict = outcome.ok ? outcome.value : { accepted: false, error: outcome.error };
    if (verdict.accepted) {
      findings.push({
        table: foreignKey.table_name,
        problem: `${label} accepted a parent of another clinic`,
      });
    } else if (extractPgErrorCode(verdict.error) !== FOREIGN_KEY_VIOLATION) {
      findings.push({
        table: foreignKey.table_name,
        problem: `${label}: ${String(verdict.error)}`,
      });
    }
  }
  return findings;
}
