import { Client } from "pg";

/**
 * Test files run in parallel on the worktree's test database. A schema change there (`ALTER
 * TABLE … DISABLE TRIGGER`, `CREATE TRIGGER`, a dropped constraint) takes a table lock that
 * waits on other files' open transactions while holding the locks it already took, and they
 * wait on it in turn: Postgres breaks the cycle with 40P01 (ticket 03/19). So the shared
 * database refuses DDL, and tests that need it live in `*.ddl.test.ts`: the "ddl" Vitest
 * project runs them one at a time on a database of their own, `*_ddl_test`.
 */

const TEST_SUFFIX = "_test";
const DDL_SUFFIX = "_ddl_test";

/** Session setting that lets the migrations (and the guard's own setup) change the schema. */
export const ALLOW_DDL_SETTING = "clinica.allow_ddl";

/** Startup option for a connection that may change the schema of a guarded database. */
export const ALLOW_DDL_OPTION = `-c ${ALLOW_DDL_SETTING}=on`;

/** The DDL lane's database: `<name>_ddl_test` next to the worktree's `<name>_test`. */
export function toDdlDatabaseUrl(testDatabaseUrl: string): string {
  const url = new URL(testDatabaseUrl);
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!name.endsWith(TEST_SUFFIX)) {
    throw new Error(
      "The test database name must end in _test to derive the DDL lane's database from it.",
    );
  }
  url.pathname = `/${name.slice(0, -TEST_SUFFIX.length)}${DDL_SUFFIX}`;
  return url.toString();
}

const GUARD_SQL = `
  CREATE SCHEMA IF NOT EXISTS test_guard;
  REVOKE ALL ON SCHEMA test_guard FROM PUBLIC;
  CREATE OR REPLACE FUNCTION test_guard.refuse_ddl() RETURNS event_trigger LANGUAGE plpgsql AS $guard$
  BEGIN
    IF coalesce(current_setting('${ALLOW_DDL_SETTING}', true), '') <> 'on' THEN
      RAISE EXCEPTION 'DDL (%) is refused in the shared test database, where files run in parallel and a schema change deadlocks them (40P01). Move the test to a *.ddl.test.ts file: the ddl project runs those one at a time on a database of their own.', tg_tag;
    END IF;
  END
  $guard$;
  DROP EVENT TRIGGER IF EXISTS refuse_ddl_in_parallel_tests;
  CREATE EVENT TRIGGER refuse_ddl_in_parallel_tests ON ddl_command_start
    EXECUTE FUNCTION test_guard.refuse_ddl();`;

/**
 * Installs the event trigger that refuses every DDL statement in `databaseUrl` unless the
 * session sets {@link ALLOW_DDL_SETTING}. It fires at `ddl_command_start`, before the
 * statement takes any lock. Needs a superuser connection, as event triggers do.
 */
export async function installDdlGuard(databaseUrl: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl, options: ALLOW_DDL_OPTION });
  await client.connect();
  try {
    await client.query(`BEGIN; ${GUARD_SQL} COMMIT;`);
  } finally {
    await client.end();
  }
}
