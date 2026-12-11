import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, expectTypeOf, inject, it } from "vitest";
import type { AppDatabase, AppTransaction, PlatformDb, PlatformTx } from "@/db";
import { asPlatformDb, platformTransaction } from "@/db";
import * as schema from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { DbOrTx } from "@/lib/audit/audit-service";

/**
 * `PlatformTx` (no clinic) and `TenantTx` (one clinic under RLS) are branded apart (spec 02, D4):
 * the compiler rejects one where the other is expected, and only the platform module mints the
 * platform brand. `pnpm typecheck` checks the type assertions below.
 */
describe("platform handle brand", () => {
  it("rejects a TenantTx where a PlatformTx is expected, and the other way round", () => {
    expectTypeOf<TenantTx>().not.toExtend<PlatformTx>();
    expectTypeOf<PlatformTx>().not.toExtend<TenantTx>();
  });

  it("rejects an unbranded drizzle handle or transaction where a PlatformTx is expected", () => {
    expectTypeOf<AppDatabase>().not.toExtend<PlatformTx>();
    expectTypeOf<AppTransaction>().not.toExtend<PlatformTx>();
  });

  it("lets the helpers shared by clinic and platform code take either brand", () => {
    expectTypeOf<TenantTx>().toExtend<DbOrTx>();
    expectTypeOf<PlatformTx>().toExtend<DbOrTx>();
    expectTypeOf<PlatformDb>().toExtend<PlatformTx>();
  });
});

describe("platformTransaction", () => {
  let pool: Pool;
  let platform: PlatformDb;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    platform = asPlatformDb(drizzle(pool, { schema }));
  });

  afterAll(async () => {
    await pool.end();
  });

  async function tableExists(name: string): Promise<boolean> {
    const result = await pool.query<{ present: boolean }>(
      "SELECT to_regclass($1) IS NOT NULL AS present",
      [name],
    );
    return result.rows[0]?.present === true;
  }

  it("commits the operation's work and returns its result", async () => {
    const table = `platform_commit_probe_${Date.now()}`;
    try {
      const result = await platformTransaction(platform, async (tx) => {
        await tx.execute(sql.raw(`CREATE TABLE ${table} (id integer)`));
        return "done";
      });

      expect(result).toBe("done");
      expect(await tableExists(table)).toBe(true);
    } finally {
      await pool.query(`DROP TABLE IF EXISTS ${table}`);
    }
  });

  it("rolls the whole operation back when it throws", async () => {
    const table = `platform_rollback_probe_${Date.now()}`;
    await expect(
      platformTransaction(platform, async (tx) => {
        await tx.execute(sql.raw(`CREATE TABLE ${table} (id integer)`));
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(await tableExists(table)).toBe(false);
  });
});
