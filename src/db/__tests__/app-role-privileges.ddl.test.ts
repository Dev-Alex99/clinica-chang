import { Pool } from "pg";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { APP_ROLE, findAppRolePrivilegeDrift } from "@/test/app-role-privileges";
import { OWNER_ROLE } from "@/test/database-owner";

/** Outcome of `statement` run as the app role inside a transaction that is always rolled back. */
async function asAppRole(
  pool: Pool,
  statement: string,
  setup?: (client: PoolClient) => Promise<void>,
): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await setup?.(client);
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    await client.query(statement);
    return "accepted";
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

describe("least privilege of the application role (clinica_chang_test)", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
  });

  afterAll(async () => {
    await pool.end();
  });

  it.each(["cid10_codes", "ciap2_codes"])(
    "lets the app role read %s but never write it",
    async (table) => {
      const outcomes = {
        select: await asAppRole(pool, `SELECT 1 FROM ${table} LIMIT 1`),
        insert: await asAppRole(
          pool,
          `INSERT INTO ${table} (code, description_pt) VALUES ('ZZ99', 'Sonda')`,
        ),
        update: await asAppRole(pool, `UPDATE ${table} SET description_pt = description_pt`),
        delete: await asAppRole(pool, `DELETE FROM ${table}`),
      };

      expect(outcomes).toEqual({
        select: "accepted",
        insert: `permission denied for table ${table}`,
        update: `permission denied for table ${table}`,
        delete: `permission denied for table ${table}`,
      });
    },
  );

  it("grants the app role exactly the privileges the allowlist declares", async () => {
    const client = await pool.connect();
    try {
      expect(await findAppRolePrivilegeDrift(client)).toEqual([]);
    } finally {
      client.release();
    }
  });

  it("names every grant beyond the allowlist, whatever form it takes", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TABLE privilege_probe_granted (id uuid PRIMARY KEY, note text)");
      await client.query(`GRANT SELECT ON privilege_probe_granted TO ${APP_ROLE}`);
      await client.query(`GRANT UPDATE (description_pt) ON cid10_codes TO ${APP_ROLE}`);
      await client.query("GRANT INSERT ON cid10_codes TO PUBLIC");
      await client.query(`GRANT CREATE ON SCHEMA public TO ${APP_ROLE}`);
      await client.query("CREATE SEQUENCE privilege_probe_seq");
      await client.query(`GRANT USAGE ON SEQUENCE privilege_probe_seq TO ${APP_ROLE}`);
      await client.query(
        "CREATE FUNCTION privilege_probe_definer() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'",
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${APP_ROLE}`,
      );
      await client.query(`REVOKE DELETE ON patients FROM ${APP_ROLE}`);

      expect(await findAppRolePrivilegeDrift(client)).toEqual([
        { object: "schema public", problem: "granted beyond the allowlist: CREATE" },
        { object: "table cid10_codes", problem: "granted beyond the allowlist: INSERT, UPDATE" },
        { object: "table patients", problem: "allowlisted but not granted: DELETE" },
        {
          object: "table privilege_probe_granted",
          problem: "granted beyond the allowlist: SELECT",
        },
        { object: "sequence privilege_probe_seq", problem: "granted beyond the allowlist: USAGE" },
        // A new function is executable by PUBLIC unless its migration revokes it.
        {
          object: "routine privilege_probe_definer()",
          problem: "granted beyond the allowlist: EXECUTE",
        },
        {
          object: expect.stringMatching(
            /^default privileges for r objects created by .+ in schema public$/,
          ),
          problem: "granted beyond the allowlist: SELECT",
        },
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("gives the app role no access to a new table that its migration did not grant", async () => {
    // Created by the schema owner, as a migration would: no default privilege of its reaches the app role.
    const createTable = async (client: PoolClient): Promise<void> => {
      await client.query(`SET LOCAL ROLE ${OWNER_ROLE}`);
      await client.query("CREATE TABLE privilege_probe_new (id uuid PRIMARY KEY, note text)");
      await client.query("CREATE SEQUENCE privilege_probe_new_seq");
    };

    const outcomes = {
      select: await asAppRole(pool, "SELECT 1 FROM privilege_probe_new", createTable),
      insert: await asAppRole(
        pool,
        "INSERT INTO privilege_probe_new (id) VALUES (gen_random_uuid())",
        createTable,
      ),
      sequence: await asAppRole(pool, "SELECT nextval('privilege_probe_new_seq')", createTable),
    };

    expect(outcomes).toEqual({
      select: "permission denied for table privilege_probe_new",
      insert: "permission denied for table privilege_probe_new",
      sequence: "permission denied for sequence privilege_probe_new_seq",
    });
  });
});
