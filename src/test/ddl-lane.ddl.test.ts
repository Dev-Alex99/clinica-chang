import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

/**
 * The DDL lane (`*.ddl.test.ts`, ticket 03/19) runs its files one at a time on a database of
 * its own, next to the shared one, so a test may change the schema inside a rolled-back
 * transaction without locking out the files that run in parallel.
 */
describe("DDL lane", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 1 });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("runs on its own *_ddl_test database", () => {
    expect(new URL(inject("testDatabaseUrl")).pathname).toMatch(/_ddl_test$/);
  });

  it("accepts schema changes", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TABLE ddl_lane_probe (id integer)");
      await client.query("ALTER TABLE professional_schedules DISABLE TRIGGER USER");
      const { rows } = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public.ddl_lane_probe') IS NOT NULL AS exists",
      );

      expect(rows).toEqual([{ exists: true }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
