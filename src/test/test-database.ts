import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, DatabaseError, Pool } from "pg";
import { connectionTarget, isDisposableDatabaseUrl } from "../db/disposable-database";
import { OWNER_ROLE } from "./database-owner";
import { ALLOW_DDL_OPTION } from "./ddl-lane";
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
  const explicit = firstNonEmpty(
    context.processEnv.DATABASE_URL_TEST,
    context.worktreeEnvFile.DATABASE_URL_TEST,
  );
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
    output = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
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
    await onMaintenanceDatabase(
      databaseUrl,
      `CREATE DATABASE "${safeDatabaseName(databaseUrl)}" OWNER ${OWNER_ROLE}`,
    );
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
    throw new Error(
      "The test database name may only contain lowercase letters, digits and underscores.",
    );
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

async function ownerRoleExists(databaseUrl: string): Promise<boolean> {
  const client = await connectToMaintenanceDatabase(databaseUrl);
  try {
    return (
      (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [OWNER_ROLE])).rowCount === 1
    );
  } finally {
    await client.end();
  }
}

/**
 * Creates the schema owner role on the test server, as `docker/postgres/init.prod.sql` does in
 * production: no superuser, BYPASSRLS, and CREATEROLE to manage the app role it creates. The test
 * server's superuser becomes it with `SET ROLE`, so it needs no password. Roles are cluster-wide,
 * so another worktree may create it at the same moment; the catalogue decides.
 */
async function ensureOwnerRole(databaseUrl: string): Promise<void> {
  if (await ownerRoleExists(databaseUrl)) {
    return;
  }
  try {
    await onMaintenanceDatabase(
      databaseUrl,
      `CREATE ROLE ${OWNER_ROLE} NOLOGIN NOSUPERUSER NOCREATEDB CREATEROLE BYPASSRLS`,
    );
  } catch (error) {
    if (!(await ownerRoleExists(databaseUrl))) {
      throw error;
    }
  }
}

async function isOwnedByOwnerRole(databaseUrl: string): Promise<boolean> {
  const client = await connectToMaintenanceDatabase(databaseUrl);
  try {
    const result = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1 AND pg_get_userbyid(datdba) = $2",
      [safeDatabaseName(databaseUrl), OWNER_ROLE],
    );
    return result.rowCount === 1;
  } finally {
    await client.end();
  }
}

/**
 * Applies the migrations as the schema owner, which `docker/migrate.mjs` logs in as in production.
 * Here the test server's superuser switches to the owner role for the whole session, so every
 * object the migrations create belongs to the owner and no statement runs with superuser rights.
 * The session may change the schema of a database that refuses DDL to tests (`./ddl-lane`).
 */
export async function migrateAsOwner(databaseUrl: string, migrationsFolder: string): Promise<void> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    options: `-c role=${OWNER_ROLE} ${ALLOW_DDL_OPTION}`,
  });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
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
    throw new Error(
      "Refusing to run tests: the test database must be local and end in _test or _dev.",
    );
  }
}

/**
 * Drops an E2E database (closing its open connections), then prepares it again from scratch.
 * Only local `*_e2e_test` databases qualify, so a stray `DATABASE_URL` can never drop the
 * development database or a worktree's unit-test database.
 */
export async function recreateTestDatabase(databaseUrl: string): Promise<void> {
  if (
    !isDisposableDatabaseUrl(databaseUrl) ||
    !safeDatabaseName(databaseUrl).endsWith(E2E_DATABASE_SUFFIX)
  ) {
    throw new Error(
      "Refusing to drop the database: only local databases ending in _e2e_test are recreated.",
    );
  }
  await onMaintenanceDatabase(
    databaseUrl,
    `DROP DATABASE IF EXISTS "${safeDatabaseName(databaseUrl)}" WITH (FORCE)`,
  );
  await prepareTestDatabase(databaseUrl);
}

/** How {@link prepareTestDatabase} migrates the database. */
export interface PrepareTestDatabaseOptions {
  /** Drizzle migrations folder (journal plus SQL files); defaults to `<cwd>/drizzle`. */
  migrationsFolder?: string;
}

/** What {@link prepareTestDatabase} had to do to bring the database up to date. */
export interface PrepareTestDatabaseResult {
  /** True when the database was stale (see {@link staleReason}) and was dropped and rebuilt. */
  recreated: boolean;
  /** Why it was rebuilt, for the run to say so; `null` when it was not. */
  reason: string | null;
}

/** Why an existing database cannot just be migrated further, or `null` when it can. */
async function staleReason(databaseUrl: string, migrationsFolder: string): Promise<string | null> {
  if (!(await isOwnedByOwnerRole(databaseUrl))) {
    return `it is not owned by ${OWNER_ROLE}, so a superuser applied its migrations`;
  }
  if (!(await isMigrationHistoryPrefix(databaseUrl, migrationsFolder))) {
    return "its applied migrations diverge from the migration journal";
  }
  return null;
}

/**
 * Drops a stale test database: its migration history no longer matches the journal (for example
 * after a migration was renumbered while merging the integration branch), or a superuser rather
 * than the schema owner built it. Only local `*_test` databases qualify: a stale `*_dev` database
 * may hold someone's data and is left to a human.
 */
async function dropStaleDatabase(databaseUrl: string, reason: string): Promise<void> {
  if (
    !isDisposableDatabaseUrl(databaseUrl) ||
    !safeDatabaseName(databaseUrl).endsWith(DATABASE_SUFFIX)
  ) {
    throw new Error(
      `Refusing to drop the database: ${reason}, and only local databases ending in _test are recreated automatically.`,
    );
  }
  await onMaintenanceDatabase(
    databaseUrl,
    `DROP DATABASE IF EXISTS "${safeDatabaseName(databaseUrl)}" WITH (FORCE)`,
  );
}

/**
 * Refuses non-disposable databases, then creates the test database if needed and migrates it as
 * the schema owner. A local `*_test` database that a superuser built, or whose applied migrations
 * are not a prefix of the journal, is dropped and rebuilt first, and the result reports it.
 */
export async function prepareTestDatabase(
  databaseUrl: string,
  options: PrepareTestDatabaseOptions = {},
): Promise<PrepareTestDatabaseResult> {
  assertDisposable(databaseUrl);
  const migrationsFolder = options.migrationsFolder ?? resolve(process.cwd(), "drizzle");
  let reason: string | null = null;

  await withDatabaseLock(databaseUrl, async () => {
    await ensureOwnerRole(databaseUrl);
    await createDatabaseIfMissing(databaseUrl);

    reason = await staleReason(databaseUrl, migrationsFolder);
    if (reason !== null) {
      await dropStaleDatabase(databaseUrl, reason);
      await createDatabaseIfMissing(databaseUrl);
    }

    await migrateAsOwner(databaseUrl, migrationsFolder);
  });

  return { recreated: reason !== null, reason };
}
