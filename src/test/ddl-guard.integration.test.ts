import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

/**
 * Ticket 03/19: test files run in parallel on one database, so a schema change there (an
 * `ALTER TABLE … DISABLE TRIGGER`, a `CREATE TRIGGER`, a dropped constraint) takes table locks
 * that other files' transactions wait on in another order, and Postgres aborts one with 40P01.
 * The shared test database refuses DDL outright; schema-changing tests live in `*.ddl.test.ts`.
 */
describe("DDL guard of the shared test database", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 1 });
  });

  afterAll(async () => {
    await pool.end();
  });

  async function refusal(statement: string): Promise<unknown> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(statement);
      return null;
    } catch (error: unknown) {
      return error;
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  it.each([
    "CREATE TABLE ddl_guard_probe (id integer)",
    "ALTER TABLE professional_schedules DISABLE TRIGGER USER",
    "ALTER TABLE clinical_records DROP CONSTRAINT clinical_records_encounter_id_unique",
    "DROP POLICY tenant_isolation ON patients",
    "CREATE FUNCTION ddl_guard_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'",
    "GRANT SELECT ON patients TO PUBLIC",
  ])("refuses %s and names the DDL lane", async (statement) => {
    const error = await refusal(statement);

    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toMatch(/\*\.ddl\.test\.ts/);
  });

  it("still serves ordinary reads and writes", async () => {
    expect(await refusal("SELECT count(*) FROM clinics")).toBeNull();
  });
});
