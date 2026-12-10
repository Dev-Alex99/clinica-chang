import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, DatabaseError, Pool } from "pg";
import { connectionTarget, isDisposableDatabaseUrl } from "../db/disposable-database";
import { isMigrationHistoryPrefix } from "./migration-history";

type EnvRecord = Readonly<Record<string, string | undefined>>;

/** Everything needed to pick the test database for one git worktree. */
export interface TestDatabaseContext {
  processEnv: EnvRecord;
  /** Absolute root of the worktree the tests run in. */
  worktreeRoot: string;
  /** Absolute root of the main checkout (equal to `worktreeRoot` outside linked worktrees). */
  mainWorktreeRoot: string;
  /** Parsed `.env` of the current worktree (empty when absent). */
  worktreeEnvFile: EnvRecord;
  /** Parsed `.env` of the main checkout (empty when absent). */
  mainEnvFile: EnvRecord;
}

const SHARED_TEST_DATABASE = "clinica_chang_test";
const DATABASE_PREFIX = "clinica_chang_";
const DATABASE_SUFFIX = "_test";
const E2E_DATABASE_SUFFIX = "_e2e_test";
const MAX_SLUG_LENGTH = 30;
// Postgres SQLSTATE: the database does not exist.
const INVALID_CATALOG_NAME = "3D000";

function firstNonEmpty(...values: ReadonlyArray<string | undefined>): string | undefined {
  return values.find((value): value is string => value !== undefined && value.length > 0);
}

/** Disposable database name owned by one linked worktree: readable slug plus a hash of its path. */
function worktreeDatabaseName(worktreeRoot: string): string {
  const slug = basename(worktreeRoot)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/_+$/, "");
  const hash = createHash("sha256").update(resolve(worktreeRoot)).digest("hex").slice(0, 8);
  return `${DATABASE_PREFIX}${slug.length > 0 ? `${slug}_` : ""}${hash}${DATABASE_SUFFIX}`;
}

/**
 * Picks the database the test suite runs against.
 *
 * An explicit `DATABASE_URL_TEST` (process environment or the worktree's own `.env`) wins as-is.
 * Otherwise the main checkout uses `clinica_chang_test`, and each linked worktree gets its own
 * `clinica_chang_<worktree>_<hash>_test` on the server configured in the main checkout's `.env`.
 */
export function resolveTestDatabaseUrl(context: TestDatabaseContext): string {
  const explicit = firstNonEmpty(context.processEnv.DATABASE_URL_TEST, context.worktreeEnvFile.DATABASE_URL_TEST);
  if (explicit !== undefined) {
    return explicit;
  }

  const isLinkedWorktree = resolve(context.worktreeRoot) !== resolve(context.mainWorktreeRoot);
  const serverUrl = firstNonEmpty(
    context.processEnv.DATABASE_URL,
    context.worktreeEnvFile.DATABASE_URL,
    isLinkedWorktree ? context.mainEnvFile.DATABASE_URL_TEST : undefined,
    isLinkedWorktree ? context.mainEnvFile.DATABASE_URL : undefined,
  );
  if (serverUrl === undefined) {
    throw new Error(
      "Configure DATABASE_URL_TEST or DATABASE_URL (environment or the main checkout's .env) before running the tests.",
    );
  }

  const url = new URL(serverUrl);
  url.pathname = `/${isLinkedWorktree ? worktreeDatabaseName(context.worktreeRoot) : SHARED_TEST_DATABASE}`;
  return url.toString();
}

function readEnvFile(directory: string): Record<string, string> {
  const envPath = resolve(directory, ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    const eqIndex = line.indexOf("=");
    if (line.startsWith("#") || eqIndex <= 0) {
      continue;
    }
    parsed[line.slice(0, eqIndex).trim()] = line.slice(eqIndex + 1).trim();
  }
  return parsed;
}

function locateWorktree(cwd: string): { worktreeRoot: string; mainWorktreeRoot: string } {
  let output: string;
  try {
    output = execFileSync("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    // Not inside a git checkout (e.g. an exported tarball): it is its own main checkout.
    return { worktreeRoot: cwd, mainWorktreeRoot: cwd };
  }

  const [worktreeRoot, commonDir] = output.trim().split(/\r?\n/);
  if (worktreeRoot === undefined || commonDir === undefined) {
    throw new Error("Unexpected output from git rev-parse while locating the worktree.");
  }
  return { worktreeRoot, mainWorktreeRoot: dirname(commonDir) };
}

/** Reads git and `.env` files to build the context for {@link resolveTestDatabaseUrl}. */
export function loadTestDatabaseContext(cwd: string, processEnv: EnvRecord): TestDatabaseContext {
  const { worktreeRoot, mainWorktreeRoot } = locateWorktree(cwd);
  return {
    processEnv,
    worktreeRoot,
    mainWorktreeRoot,
    worktreeEnvFile: readEnvFile(worktreeRoot),
    mainEnvFile: readEnvFile(mainWorktreeRoot),
  };
}

function isPostgresError(error: unknown, code: string): boolean {
  return error instanceof DatabaseError && error.code === code;
}

async function databaseExists(databaseUrl: string): Promise<boolean> {
  const client = new Client({ connectionString: databaseUrl });
  try {
    await client.connect();
  } catch (error) {
    if (isPostgresError(error, INVALID_CATALOG_NAME)) {
      return false;
    }
    throw error;
  }
  await client.end();
  return true;
}

async function createDatabaseIfMissing(databaseUrl: string): Promise<void> {
  if (await databaseExists(databaseUrl)) {
    return;
  }

  try {
    await onMaintenanceDatabase(databaseUrl, `CREATE DATABASE "${safeDatabaseName(databaseUrl)}"`);
  } catch (error) {
    // A run outside the lock (or an older checkout) may have created it first; Postgres reports
    // that as 42P04 or as 23505 on pg_database, so trust the catalog rather than the code.
    if (!(await databaseExists(databaseUrl))) {
      throw error;
    }
  }
}

function safeDatabaseName(databaseUrl: string): string {
  const databaseName = connectionTarget(databaseUrl).database ?? "";
  if (!/^[a-z0-9_]+$/.test(databaseName)) {
    throw new Error("The test database name may only contain lowercase letters, digits and underscores.");
  }
  return databaseName;
}

async function connectToMaintenanceDatabase(databaseUrl: string): Promise<Client> {
  const maintenance = new URL(databaseUrl);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  return client;
}

/** Runs one statement on the server's `postgres` maintenance database. */
async function onMaintenanceDatabase(databaseUrl: string, statement: string): Promise<void> {
  const client = await connectToMaintenanceDatabase(databaseUrl);
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * Serialises every run that prepares the same database (for example `pnpm test` next to
 * `pnpm test:watch` in a fresh worktree): both `CREATE DATABASE` and the migrations race otherwise.
 * The advisory lock lives on the maintenance database and is released when the session ends.
 */
async function withDatabaseLock(databaseUrl: string, work: () => Promise<void>): Promise<void> {
  const client = await connectToMaintenanceDatabase(databaseUrl);
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [safeDatabaseName(databaseUrl)]);
    await work();
  } finally {
    await client.end();
  }
}

function assertDisposable(databaseUrl: string): void {
  if (!isDisposableDatabaseUrl(databaseUrl)) {
    throw new Error("Refusing to run tests: the test database must be local and end in _test or _dev.");
  }
}

/**
 * Drops an E2E database (closing its open connections), then prepares it again from scratch.
 * Only local `*_e2e_test` databases qualify, so a stray `DATABASE_URL` can never drop the
 * development database or a worktree's unit-test database.
 */
export async function recreateTestDatabase(databaseUrl: string): Promise<void> {
  if (!isDisposableDatabaseUrl(databaseUrl) || !safeDatabaseName(databaseUrl).endsWith(E2E_DATABASE_SUFFIX)) {
    throw new Error("Refusing to drop the database: only local databases ending in _e2e_test are recreated.");
  }
  await onMaintenanceDatabase(databaseUrl, `DROP DATABASE IF EXISTS "${safeDatabaseName(databaseUrl)}" WITH (FORCE)`);
  await prepareTestDatabase(databaseUrl);
}

/** How {@link prepareTestDatabase} migrates the database. */
export interface PrepareTestDatabaseOptions {
  /** Drizzle migrations folder (journal plus SQL files); defaults to `<cwd>/drizzle`. */
  migrationsFolder?: string;
}

/** What {@link prepareTestDatabase} had to do to bring the database up to date. */
export interface PrepareTestDatabaseResult {
  /** True when the applied migrations diverged from the journal and the database was dropped and rebuilt. */
  recreated: boolean;
}

/**
 * Drops a test database whose migration history no longer matches the journal (for example
 * after a migration was renumbered while merging the integration branch). Only local `*_test`
 * databases qualify: a diverged `*_dev` database may hold someone's data and is left to a human.
 */
async function dropStaleDatabase(databaseUrl: string): Promise<void> {
  if (!isDisposableDatabaseUrl(databaseUrl) || !safeDatabaseName(databaseUrl).endsWith(DATABASE_SUFFIX)) {
    throw new Error(
      "Refusing to drop the database: its applied migrations diverge from the migration journal, " +
        "and only local databases ending in _test are recreated automatically.",
    );
  }
  await onMaintenanceDatabase(databaseUrl, `DROP DATABASE IF EXISTS "${safeDatabaseName(databaseUrl)}" WITH (FORCE)`);
}

/**
 * Refuses non-disposable databases, then creates the test database if needed and migrates it.
 * A local `*_test` database whose applied migrations are not a prefix of the journal is dropped
 * and rebuilt first, and the result reports it.
 */
export async function prepareTestDatabase(
  databaseUrl: string,
  options: PrepareTestDatabaseOptions = {},
): Promise<PrepareTestDatabaseResult> {
  assertDisposable(databaseUrl);
  const migrationsFolder = options.migrationsFolder ?? resolve(process.cwd(), "drizzle");
  let recreated = false;

  await withDatabaseLock(databaseUrl, async () => {
    await createDatabaseIfMissing(databaseUrl);

    if (!(await isMigrationHistoryPrefix(databaseUrl, migrationsFolder))) {
      await dropStaleDatabase(databaseUrl);
      await createDatabaseIfMissing(databaseUrl);
      recreated = true;
    }

    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      await migrate(drizzle(pool), { migrationsFolder });
    } finally {
      await pool.end();
    }
  });

  return { recreated };
}
