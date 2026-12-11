import { Client } from "pg";
import { z } from "zod";

/** The role the server's queries really run as, and whether Row-Level Security binds it. */
export interface RuntimeRole {
  /** `current_user`: the login role, or the role chosen with `SET ROLE` / `-c role=`. */
  readonly name: string;
  /** False for a superuser or a BYPASSRLS role: no policy filters its rows (spec 02, D4). */
  readonly rlsEnforced: boolean;
}

/** Anything that runs one SQL text and returns its rows: a `pg` Client, PoolClient or Pool. */
export interface SqlQueryable {
  query(text: string): Promise<{ rows: unknown[] }>;
}

const roleRowSchema = z.object({
  name: z.string().min(1),
  is_superuser: z.boolean(),
  bypasses_rls: z.boolean(),
});

// `current_user` already follows `SET ROLE`, so a superuser login acting as the app role is judged
// by the app role's attributes, exactly the role the policies are checked against.
export const RUNTIME_ROLE_QUERY = `
  SELECT r.rolname AS name, r.rolsuper AS is_superuser, r.rolbypassrls AS bypasses_rls
  FROM pg_roles r
  WHERE r.rolname = current_user
`;

/** Raised when the server's connection could read every clinic's rows; names only the role. */
export class UnrestrictedDatabaseRoleError extends Error {
  constructor(readonly role: string) {
    super(
      `The database role "${role}" is a superuser or has BYPASSRLS, so it would bypass Row-Level Security ` +
        "and see every clinic's data. Point DATABASE_URL at the application role clinica_chang_app.",
    );
    this.name = "UnrestrictedDatabaseRoleError";
  }
}

/** Reads the single row {@link RUNTIME_ROLE_QUERY} returns. */
export function parseRuntimeRole(rows: readonly unknown[]): RuntimeRole {
  const row = roleRowSchema.parse(rows[0]);
  return { name: row.name, rlsEnforced: !row.is_superuser && !row.bypasses_rls };
}

export async function readRuntimeRole(database: SqlQueryable): Promise<RuntimeRole> {
  const { rows } = await database.query(RUNTIME_ROLE_QUERY);
  return parseRuntimeRole(rows);
}

/**
 * Fail-closed start-up guard: resolves only when `databaseUrl` connects as a role bound by
 * Row-Level Security. A role that bypasses it, or a database it cannot reach, rejects.
 * There is deliberately no switch to skip it.
 */
export async function assertRuntimeRoleIsRestricted(databaseUrl: string): Promise<RuntimeRole> {
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  let role: RuntimeRole;
  try {
    role = await readRuntimeRole(client);
  } finally {
    await client.end();
  }
  if (!role.rlsEnforced) {
    throw new UnrestrictedDatabaseRoleError(role.name);
  }
  return role;
}
