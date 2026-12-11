import { escapeIdentifier } from "pg";
import type { ClientBase } from "pg";
import { MIXED_TABLES } from "../tenancy-classification";

/**
 * SQL probes of spec 02 (D4–D6) generated from the catalogue: every table of `public` with a
 * `clinic_id` column is probed, so a new clinic table is covered without touching the suite.
 *
 * Each probe runs inside the caller's open transaction on a schema-owner connection and wraps
 * every statement in a savepoint that it rolls back, so nothing a probe writes survives, and a
 * caller may first change the schema (drop a policy) in the same transaction.
 */

export const APP_ROLE = "clinica_chang_app";

/** Column that owner-scoped tables (psychology) compare with `app.psychologist_id`. */
const OWNER_COLUMN = "psychologist_id";

export interface ProbeFinding {
  readonly table: string;
  readonly problem: string;
}

/** Tables of `public` that carry `clinic_id`: the clinic tables, read from the catalogue. */
export async function listClinicTables(client: ClientBase): Promise<readonly string[]> {
  const result = await client.query<{ table_name: string }>(`
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'clinic_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
    ORDER BY c.relname`);
  return result.rows.map((row) => row.table_name);
}

export type Attempt<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

/** Runs `statement` in a savepoint that is always rolled back; returns its outcome. */
export async function attempt<T>(
  client: ClientBase,
  statement: () => Promise<T>,
): Promise<Attempt<T>> {
  await client.query("SAVEPOINT isolation_probe");
  try {
    return { ok: true, value: await statement() };
  } catch (error: unknown) {
    return { ok: false, error };
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT isolation_probe");
  }
}

/**
 * Switches the current savepoint to the app role inside `clinicId`'s scope (no scope with `null`),
 * acting as the psychologist `psychologistId` when given, as owner-scoped tables require.
 */
async function actAsApp(
  client: ClientBase,
  clinicId: string | null,
  psychologistId: string | null = null,
): Promise<void> {
  await client.query(`SET LOCAL ROLE ${escapeIdentifier(APP_ROLE)}`);
  await client.query(
    "SELECT set_config('app.clinic_id', $1, true), set_config('app.psychologist_id', $2, true)",
    [clinicId ?? "", psychologistId ?? ""],
  );
}

async function countWhere(
  client: ClientBase,
  table: string,
  where: string,
  params: readonly unknown[],
): Promise<number> {
  const result = await client.query<{ rows: number }>(
    `SELECT count(*)::int AS rows FROM ${escapeIdentifier(table)} WHERE ${where}`,
    [...params],
  );
  return result.rows[0]?.rows ?? 0;
}

/**
 * Owners of `clinicId`'s rows in an owner-scoped table, read as the schema owner; `[null]` for
 * other tables. Probes act as each owner, the strongest position a psychologist could take.
 */
async function rowOwners(
  client: ClientBase,
  table: string,
  clinicId: string,
): Promise<readonly (string | null)[]> {
  const column = await client.query(
    `SELECT 1 FROM pg_attribute
     WHERE attrelid = to_regclass($1) AND attname = $2 AND NOT attisdropped`,
    [`public.${escapeIdentifier(table)}`, OWNER_COLUMN],
  );
  if (column.rows.length === 0) {
    return [null];
  }
  const owners = await client.query<{ owner: string }>(
    `SELECT DISTINCT ${escapeIdentifier(OWNER_COLUMN)}::text AS owner FROM ${escapeIdentifier(table)} WHERE clinic_id = $1`,
    [clinicId],
  );
  return owners.rows.length === 0 ? [null] : owners.rows.map((row) => row.owner);
}

/** Rows each clinic table holds for `clinicId`, read as the owner (no RLS). */
export async function countRowsOfClinic(
  client: ClientBase,
  tables: readonly string[],
  clinicId: string,
): Promise<ReadonlyMap<string, number>> {
  const counts = new Map<string, number>();
  for (const table of tables) {
    counts.set(table, await countWhere(client, table, "clinic_id = $1", [clinicId]));
  }
  return counts;
}

/** With the scope of `viewer`, `count(*) WHERE clinic_id = owner` must be 0 in every table. */
export async function probeForeignRowsVisible(
  client: ClientBase,
  tables: readonly string[],
  viewer: string,
  owner: string,
): Promise<ProbeFinding[]> {
  const findings: ProbeFinding[] = [];
  for (const table of tables) {
    for (const psychologistId of await rowOwners(client, table, owner)) {
      const outcome = await attempt(client, async () => {
        await actAsApp(client, viewer, psychologistId);
        return countWhere(client, table, "clinic_id = $1", [owner]);
      });
      if (!outcome.ok) {
        findings.push({ table, problem: `count failed: ${String(outcome.error)}` });
      } else if (outcome.value !== 0) {
        findings.push({ table, problem: `the other clinic's scope sees ${outcome.value} row(s)` });
      }
    }
  }
  return findings;
}

/** Without a scope, the app role must see no clinic row (platform events of mixed tables aside). */
export async function probeUnscopedRows(
  client: ClientBase,
  tables: readonly string[],
  clinicIds: readonly string[],
): Promise<ProbeFinding[]> {
  const findings: ProbeFinding[] = [];
  for (const table of tables) {
    const where = MIXED_TABLES.has(table) ? "clinic_id IS NOT NULL" : "true";
    const owners = new Set<string | null>();
    for (const clinicId of clinicIds) {
      for (const owner of await rowOwners(client, table, clinicId)) {
        owners.add(owner);
      }
    }
    for (const psychologistId of owners) {
      const outcome = await attempt(client, async () => {
        await actAsApp(client, null, psychologistId);
        return countWhere(client, table, where, []);
      });
      if (!outcome.ok) {
        findings.push({ table, problem: `count failed: ${String(outcome.error)}` });
      } else if (outcome.value !== 0) {
        findings.push({ table, problem: `no scope, yet ${outcome.value} row(s) are visible` });
      }
    }
  }
  return findings;
}

/** One row of `clinicId` in `table` as JSON, read as the owner, or `null`. */
async function sampleRow(
  client: ClientBase,
  table: string,
  clinicId: string,
): Promise<Record<string, unknown> | null> {
  const result = await client.query<{ row: Record<string, unknown> }>(
    `SELECT to_jsonb(t) AS row FROM ${escapeIdentifier(table)} t WHERE clinic_id = $1 LIMIT 1`,
    [clinicId],
  );
  return result.rows[0]?.row ?? null;
}

function ownerOf(row: Record<string, unknown>): string | null {
  const owner = row[OWNER_COLUMN];
  return typeof owner === "string" ? owner : null;
}

/**
 * Inside the scope of `actor`, the app role copies one of its own rows of each table with
 * `clinic_id = victim`, and moves one of its own rows to `victim`: both must be refused.
 * It also updates and deletes the victim's rows by `clinic_id`, which must touch none.
 */
export async function probeForeignWrites(
  client: ClientBase,
  tables: readonly string[],
  actor: string,
  victim: string,
): Promise<ProbeFinding[]> {
  const findings: ProbeFinding[] = [];
  for (const table of tables) {
    const name = escapeIdentifier(table);
    const own = await sampleRow(client, table, actor);
    if (own === null) {
      findings.push({ table, problem: "the acting clinic has no row to copy or move" });
      continue;
    }
    const insert = await attempt(client, async () => {
      await actAsApp(client, actor, ownerOf(own));
      return client.query(
        `INSERT INTO ${name}
         SELECT (jsonb_populate_record(NULL::${name}, $1::jsonb || jsonb_build_object('clinic_id', $2::uuid))).*`,
        [JSON.stringify(own), victim],
      );
    });
    if (insert.ok) {
      findings.push({ table, problem: "an INSERT naming another clinic was accepted" });
    }
    const move = await attempt(client, async () => {
      await actAsApp(client, actor, ownerOf(own));
      return client.query(`UPDATE ${name} SET clinic_id = $2 WHERE to_jsonb(${name}) = $1::jsonb`, [
        JSON.stringify(own),
        victim,
      ]);
    });
    if (move.ok && (move.value.rowCount ?? 0) > 0) {
      findings.push({ table, problem: "an UPDATE moving a row to another clinic was accepted" });
    }
    for (const psychologistId of await rowOwners(client, table, victim)) {
      for (const verb of ["UPDATE", "DELETE"] as const) {
        const statement =
          verb === "UPDATE"
            ? `UPDATE ${name} SET clinic_id = clinic_id WHERE clinic_id = $1`
            : `DELETE FROM ${name} WHERE clinic_id = $1`;
        const touched = await attempt(client, async () => {
          await actAsApp(client, actor, psychologistId);
          return client.query(statement, [victim]);
        });
        if (touched.ok && (touched.value.rowCount ?? 0) > 0) {
          findings.push({
            table,
            problem: `${verb} reached ${touched.value.rowCount} row(s) of another clinic`,
          });
        }
      }
    }
  }
  return findings;
}
