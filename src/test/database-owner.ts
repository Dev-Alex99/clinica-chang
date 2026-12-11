import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ClientBase } from "pg";

/**
 * The schema owner (spec 02, ticket 13): it applies the migrations and owns every table and
 * routine. It is not a superuser, but it has BYPASSRLS, so the `SECURITY DEFINER` locators and
 * `list_user_clinics` can read clinic rows under `FORCE ROW LEVEL SECURITY`.
 */
export const OWNER_ROLE = "clinica_chang_owner";

export interface DefinerOwnershipViolation {
  readonly routine: string;
  readonly owner: string;
  readonly problem: string;
}

interface DefinerRow {
  readonly routine: string;
  readonly owner: string;
  readonly is_superuser: boolean;
  readonly bypasses_rls: boolean;
}

/** Every `SECURITY DEFINER` routine of `public`, trigger functions included, with its owner. */
const DEFINER_ROUTINES_SQL = `
  SELECT p.oid::regprocedure::text AS routine, r.rolname AS owner,
         r.rolsuper AS is_superuser, r.rolbypassrls AS bypasses_rls
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'public' AND p.prosecdef
  ORDER BY 1`;

/**
 * Lists the `SECURITY DEFINER` routines whose owner would not see clinic rows under forced RLS
 * (no BYPASSRLS) or is a superuser (the migrations must run as the dedicated owner instead).
 * Empty means every definer routine runs with the owner's rights as designed.
 */
export async function findDefinerOwnershipViolations(
  client: ClientBase,
): Promise<DefinerOwnershipViolation[]> {
  const { rows } = await client.query<DefinerRow>(DEFINER_ROUTINES_SQL);
  const violations: DefinerOwnershipViolation[] = [];
  for (const row of rows) {
    if (row.is_superuser) {
      violations.push({ routine: row.routine, owner: row.owner, problem: "owner is a superuser" });
    } else if (!row.bypasses_rls) {
      violations.push({ routine: row.routine, owner: row.owner, problem: "owner lacks BYPASSRLS" });
    }
  }
  return violations;
}

/**
 * The script the operator runs once, as the superuser, on an instance deployed before ticket 13
 * (docs/09): it hands every object to the owner role so the owner can apply the next migrations.
 */
export const OWNER_ADOPTION_SCRIPT = resolve(process.cwd(), "docker/postgres/adopt-owner-role.sql");

/** Runs {@link OWNER_ADOPTION_SCRIPT} through `client`, which must be a superuser session. */
export async function runOwnerAdoption(client: ClientBase): Promise<void> {
  await client.query(readFileSync(OWNER_ADOPTION_SCRIPT, "utf8"));
}

interface ForeignOwnedRow {
  readonly object: string;
}

/**
 * Objects of the application (database, schemas `public` and `drizzle`, and their relations,
 * routines and types) whose owner is not the owner role. Objects of an extension are left out:
 * they belong to the extension, not to the migrations.
 */
const FOREIGN_OWNED_SQL = `
  WITH owner AS (SELECT oid FROM pg_roles WHERE rolname = $1),
  app_schemas AS (SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('public', 'drizzle')),
  extension_members AS (SELECT classid, objid FROM pg_depend WHERE deptype = 'e')
  SELECT 'database ' || d.datname AS object
  FROM pg_database d WHERE d.datname = current_database() AND d.datdba <> (SELECT oid FROM owner)
  UNION ALL
  SELECT 'schema ' || n.nspname
  FROM pg_namespace n JOIN app_schemas s ON s.oid = n.oid
  WHERE n.nspowner NOT IN ((SELECT oid FROM owner), 'pg_database_owner'::regrole)
  UNION ALL
  SELECT 'relation ' || s.nspname || '.' || c.relname
  FROM pg_class c JOIN app_schemas s ON s.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') AND c.relowner <> (SELECT oid FROM owner)
    AND (c.tableoid, c.oid) NOT IN (SELECT classid, objid FROM extension_members)
  UNION ALL
  SELECT 'routine ' || p.oid::regprocedure::text
  FROM pg_proc p JOIN app_schemas s ON s.oid = p.pronamespace
  WHERE p.proowner <> (SELECT oid FROM owner)
    AND (p.tableoid, p.oid) NOT IN (SELECT classid, objid FROM extension_members)
  UNION ALL
  SELECT 'type ' || t.oid::regtype::text
  FROM pg_type t JOIN app_schemas s ON s.oid = t.typnamespace
  WHERE t.typtype IN ('e', 'd', 'r', 'm') AND t.typowner <> (SELECT oid FROM owner)
    AND (t.tableoid, t.oid) NOT IN (SELECT classid, objid FROM extension_members)
  ORDER BY 1`;

/** Lists what the owner role does not own yet; empty once the owner owns the whole schema. */
export async function findObjectsNotOwnedByOwner(client: ClientBase): Promise<string[]> {
  const { rows } = await client.query<ForeignOwnedRow>(FOREIGN_OWNED_SQL, [OWNER_ROLE]);
  return rows.map((row) => row.object);
}
