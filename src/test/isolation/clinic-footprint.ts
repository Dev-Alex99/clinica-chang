import { escapeIdentifier } from "pg";
import type { ClientBase } from "pg";

/**
 * Everything a clinic owns, read as the schema owner: its rows in every clinic table, its own
 * `clinics` row, and the global identity rows (users, sessions) of its members. A digest per
 * table lets a probe prove that an operation of another clinic changed none of it.
 */
export type ClinicFootprint = ReadonlyMap<string, string>;

const MEMBER_FILTER = "id IN (SELECT user_id FROM user_roles WHERE clinic_id = $1)";

async function digest(
  client: ClientBase,
  table: string,
  where: string,
  clinicId: string,
): Promise<string> {
  const result = await client.query<{ rows: number; digest: string | null }>(
    `SELECT count(*)::int AS rows, md5(string_agg(t::text, '|' ORDER BY t::text)) AS digest
     FROM ${escapeIdentifier(table)} t WHERE ${where}`,
    [clinicId],
  );
  const row = result.rows[0];
  return `${row?.rows ?? 0}:${row?.digest ?? ""}`;
}

export async function clinicFootprint(
  client: ClientBase,
  clinicTables: readonly string[],
  clinicId: string,
): Promise<ClinicFootprint> {
  const footprint = new Map<string, string>();
  for (const table of clinicTables) {
    footprint.set(table, await digest(client, table, "clinic_id = $1", clinicId));
  }
  footprint.set("clinics", await digest(client, "clinics", "id = $1", clinicId));
  footprint.set("users", await digest(client, "users", MEMBER_FILTER, clinicId));
  footprint.set(
    "sessions",
    await digest(
      client,
      "sessions",
      `user_id IN (SELECT user_id FROM user_roles WHERE clinic_id = $1)`,
      clinicId,
    ),
  );
  return footprint;
}

/** Tables whose digest differs between two footprints of the same clinic. */
export function changedTables(before: ClinicFootprint, after: ClinicFootprint): string[] {
  const tables = new Set([...before.keys(), ...after.keys()]);
  return [...tables].filter((table) => before.get(table) !== after.get(table)).sort();
}

/**
 * Identifiers that belong to the clinic alone: the `id` of each of its rows in every clinic table
 * and the ids of its members' accounts, minus `shared` (accounts that are members elsewhere too).
 */
export async function clinicIdentifiers(
  client: ClientBase,
  clinicTables: readonly string[],
  clinicId: string,
  shared: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const withId = await client.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'id' AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
    [[...clinicTables]],
  );
  const identifiers = new Set<string>();
  for (const { table_name: table } of withId.rows) {
    const rows = await client.query<{ id: string }>(
      `SELECT id::text AS id FROM ${escapeIdentifier(table)} WHERE clinic_id = $1`,
      [clinicId],
    );
    for (const row of rows.rows) {
      identifiers.add(row.id);
    }
  }
  const members = await client.query<{ id: string }>(
    `SELECT id::text AS id FROM users WHERE ${MEMBER_FILTER}`,
    [clinicId],
  );
  for (const row of members.rows) {
    identifiers.add(row.id);
  }
  for (const id of shared) {
    identifiers.delete(id);
  }
  return identifiers;
}

function serializable(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("latin1");
  }
  if (value instanceof Map) {
    return Object.fromEntries(value);
  }
  if (value instanceof Set) {
    return [...value];
  }
  return value;
}

/** A flat text of any service result, buffers included, to search for another clinic's data. */
export function serializeOutcome(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value, (_key, nested: unknown) => serializable(nested)) ?? "";
}

/**
 * Pieces of the victim clinic found in `text`: its identifiers and text markers (the graph's tag,
 * the clinic's names), after removing the
 * values the probe itself sent (`echoed`), which a service may legitimately repeat back.
 */
export function findLeaks(
  text: string,
  victim: { readonly identifiers: ReadonlySet<string>; readonly markers: readonly string[] },
  echoed: ReadonlySet<string>,
): string[] {
  let scrubbed = text;
  for (const value of echoed) {
    scrubbed = scrubbed.split(value).join("<echo>");
  }
  const leaks = [...victim.identifiers].filter((identifier) => scrubbed.includes(identifier));
  return [...leaks, ...victim.markers.filter((marker) => scrubbed.includes(marker))];
}
