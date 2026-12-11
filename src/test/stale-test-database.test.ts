import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, describe, expect, inject, it } from "vitest";
import { OWNER_ROLE } from "./database-owner";
import { MIGRATION_TEST_TIMEOUT_MS } from "./migration-database";
import { prepareTestDatabase } from "./test-database";

interface FakeMigration {
  tag: string;
  when: number;
  sql: string;
}

const scratchRoot = mkdtempSync(join(tmpdir(), "clinica-chang-journals-"));
const createdDatabases: string[] = [];

/** Writes a drizzle migrations folder (journal plus SQL files) and returns its path. */
function journal(name: string, migrations: readonly FakeMigration[]): string {
  const folder = join(scratchRoot, name);
  mkdirSync(join(folder, "meta"), { recursive: true });
  for (const migration of migrations) {
    writeFileSync(join(folder, `${migration.tag}.sql`), migration.sql);
  }
  writeFileSync(
    join(folder, "meta", "_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "postgresql",
      entries: migrations.map((migration, idx) => ({
        idx,
        version: "7",
        when: migration.when,
        tag: migration.tag,
        breakpoints: true,
      })),
    }),
  );
  return folder;
}

/** A fresh local database URL on the test server, dropped after the suite. */
function scratchDatabaseUrl(suffix: "_test" | "_dev"): string {
  const url = new URL(inject("testDatabaseUrl"));
  const name = `clinica_chang_stale_${randomBytes(4).toString("hex")}${suffix}`;
  url.pathname = `/${name}`;
  createdDatabases.push(name);
  return url.toString();
}

async function query(databaseUrl: string, statement: string): Promise<Record<string, unknown>[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query<Record<string, unknown>>(statement)).rows;
  } finally {
    await client.end();
  }
}

async function tableExists(databaseUrl: string, table: string): Promise<boolean> {
  const rows = await query(
    databaseUrl,
    `SELECT to_regclass('public.${table}') IS NOT NULL AS present`,
  );
  return rows[0]?.present === true;
}

const base: FakeMigration = {
  tag: "0000_base",
  when: 1_000,
  sql: "CREATE TABLE base_marker (id integer);",
};
const mine: FakeMigration = {
  tag: "0001_mine",
  when: 2_000,
  sql: "CREATE TYPE mine_kind AS ENUM ('a');",
};
const theirs: FakeMigration = {
  tag: "0001_theirs",
  when: 2_000,
  sql: "CREATE TABLE theirs_marker (id integer);",
};
const mineRenumbered: FakeMigration = { tag: "0002_mine", when: 3_000, sql: mine.sql };

afterAll(async () => {
  const maintenance = new URL(inject("testDatabaseUrl"));
  maintenance.pathname = "/postgres";
  for (const name of createdDatabases) {
    await query(maintenance.toString(), `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
  rmSync(scratchRoot, { recursive: true, force: true });
}, MIGRATION_TEST_TIMEOUT_MS);

describe(
  "prepareTestDatabase with a stale migration history",
  { timeout: MIGRATION_TEST_TIMEOUT_MS },
  () => {
    it("recreates a disposable test database whose applied migrations diverge from the journal, then migrates it", async () => {
      const databaseUrl = scratchDatabaseUrl("_test");
      await prepareTestDatabase(databaseUrl, {
        migrationsFolder: journal("diverge-a", [base, mine]),
      });
      await query(databaseUrl, "CREATE TABLE stale_sentinel (id integer)");

      const result = await prepareTestDatabase(databaseUrl, {
        migrationsFolder: journal("diverge-b", [base, theirs, mineRenumbered]),
      });

      expect(result.recreated).toBe(true);
      expect(await tableExists(databaseUrl, "stale_sentinel")).toBe(false);
      expect(await tableExists(databaseUrl, "base_marker")).toBe(true);
      expect(await tableExists(databaseUrl, "theirs_marker")).toBe(true);
      const types = await query(databaseUrl, "SELECT 1 FROM pg_type WHERE typname = 'mine_kind'");
      expect(types).toHaveLength(1);
      const applied = await query(
        databaseUrl,
        "SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id",
      );
      expect(applied.map((row) => Number(row.created_at))).toEqual([1_000, 2_000, 3_000]);
    });

    it("only migrates, without recreating, when the applied history is a prefix of the journal", async () => {
      const databaseUrl = scratchDatabaseUrl("_test");
      const first = await prepareTestDatabase(databaseUrl, {
        migrationsFolder: journal("prefix-a", [base]),
      });
      await query(databaseUrl, "CREATE TABLE kept_sentinel (id integer)");

      const second = await prepareTestDatabase(databaseUrl, {
        migrationsFolder: journal("prefix-b", [base, theirs]),
      });

      expect(first.recreated).toBe(false);
      expect(second.recreated).toBe(false);
      expect(await tableExists(databaseUrl, "kept_sentinel")).toBe(true);
      expect(await tableExists(databaseUrl, "theirs_marker")).toBe(true);
    });

    it("recreates a disposable test database that a superuser migrated, so the schema owner applies every migration", async () => {
      const databaseUrl = scratchDatabaseUrl("_test");
      const maintenance = new URL(databaseUrl);
      maintenance.pathname = "/postgres";
      await query(
        maintenance.toString(),
        `CREATE DATABASE "${new URL(databaseUrl).pathname.slice(1)}"`,
      );
      await query(databaseUrl, "CREATE TABLE superuser_sentinel (id integer)");

      const result = await prepareTestDatabase(databaseUrl, {
        migrationsFolder: journal("owner-a", [base]),
      });

      expect(result.recreated).toBe(true);
      expect(await tableExists(databaseUrl, "superuser_sentinel")).toBe(false);
      const owners = await query(
        databaseUrl,
        `SELECT pg_get_userbyid(d.datdba) AS database_owner, pg_get_userbyid(c.relowner) AS table_owner
       FROM pg_database d, pg_class c
       WHERE d.datname = current_database() AND c.oid = 'public.base_marker'::regclass`,
      );
      expect(owners).toEqual([{ database_owner: OWNER_ROLE, table_owner: OWNER_ROLE }]);
    });

    it("refuses to drop a diverged database that is not a *_test database, leaving it untouched", async () => {
      const databaseUrl = scratchDatabaseUrl("_dev");
      await prepareTestDatabase(databaseUrl, { migrationsFolder: journal("dev-a", [base, mine]) });
      await query(databaseUrl, "CREATE TABLE dev_sentinel (id integer)");

      await expect(
        prepareTestDatabase(databaseUrl, {
          migrationsFolder: journal("dev-b", [base, theirs, mineRenumbered]),
        }),
      ).rejects.toThrow(/Refusing to drop/);
      expect(await tableExists(databaseUrl, "dev_sentinel")).toBe(true);
    });
  },
);
