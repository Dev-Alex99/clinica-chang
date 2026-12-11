import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import { z } from "zod";
import { migrateAsOwner, prepareTestDatabase } from "./test-database";

/**
 * Disposable databases for migration tests: built up to an older migration, seeded with the
 * schema of that time, then migrated to the latest one, as production will be.
 */
const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle");

const journalSchema = z
  .object({
    entries: z.array(z.object({ tag: z.string() }).passthrough()),
  })
  .passthrough();

/**
 * Per-test timeout of the tests that create a database and replay migrations on it (CREATE
 * DATABASE, dozens of DDL migrations, DROP DATABASE ... WITH (FORCE)). Alone they take 1–3 s; with
 * several worktrees running `pnpm test` on the same PostgreSQL they queue behind each other's
 * catalog locks and pass 5 s (env/03). Only these tests get it: the global 5 s stays, so a slow
 * ordinary test still fails.
 */
export const MIGRATION_TEST_TIMEOUT_MS = 60_000;

/** A disposable database next to the worktree's test database, reserved for one test file. */
export function migrationDatabaseUrl(testDatabaseUrl: string, purpose: string): string {
  const url = new URL(testDatabaseUrl);
  const hash = createHash("sha256").update(url.pathname).digest("hex").slice(0, 8);
  url.pathname = `/clinica_chang_${purpose}_${hash}_test`;
  return url.toString();
}

/** Copy of `drizzle/` whose journal stops at `tag`. */
function migrationsFolderUpTo(tag: string): string {
  const folder = mkdtempSync(join(tmpdir(), "clinica-migrations-"));
  cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = journalSchema.parse(JSON.parse(readFileSync(journalPath, "utf8")));
  const cut = journal.entries.findIndex((entry) => entry.tag === tag);
  if (cut < 0) {
    throw new Error(`Migration ${tag} not found in the journal`);
  }
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut + 1) }),
  );
  return folder;
}

export async function dropDatabase(databaseUrl: string): Promise<void> {
  const maintenance = new URL(databaseUrl);
  const name = maintenance.pathname.slice(1);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await client.end();
  }
}

/** Rebuilds the database with the migrations up to `tag`; `seed` runs against that old schema. */
export async function databaseAtMigration(
  databaseUrl: string,
  tag: string,
  seed: (client: Client) => Promise<void>,
): Promise<void> {
  const folder = migrationsFolderUpTo(tag);
  try {
    await dropDatabase(databaseUrl);
    await prepareTestDatabase(databaseUrl, { migrationsFolder: folder });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await seed(client);
  } finally {
    await client.end();
  }
}

/** Applies the remaining migrations as the schema owner, as production does. */
export async function migrateToLatest(databaseUrl: string): Promise<void> {
  await migrateAsOwner(databaseUrl, MIGRATIONS_DIR);
}

/**
 * Rebuilds the database as an instance deployed before ticket 13 holds it: created and migrated up
 * to `tag` by the server's superuser, which therefore owns every object.
 */
export async function superuserDatabaseAtMigration(
  databaseUrl: string,
  tag: string,
): Promise<void> {
  const folder = migrationsFolderUpTo(tag);
  try {
    await dropDatabase(databaseUrl);
    const maintenance = new URL(databaseUrl);
    const name = maintenance.pathname.slice(1);
    maintenance.pathname = "/postgres";
    const client = new Client({ connectionString: maintenance.toString() });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE "${name}"`);
    } finally {
      await client.end();
    }
    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      await migrate(drizzle(pool), { migrationsFolder: folder });
    } finally {
      await pool.end();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
