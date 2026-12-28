// @ts-check
/**
 * Core guards, worktree-hash matching, classification, and drop orchestration for
 * `scripts/clean-test-dbs.mjs` (`pnpm db:clean-test-dbs`).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseConnectionString } from "pg-connection-string";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const DATABASE_PREFIX = "clinica_chang_";
const MAX_SLUG_LENGTH = 30;
// Postgres SQLSTATE: database is being accessed by other users.
const OBJECT_IN_USE = "55006";

/** Main checkout test databases that must never be dropped even though `_e2e_test`/`_ddl_test` match the worktree regex. */
export const PROTECTED_MAIN_DATABASES = new Set([
  "clinica_chang_test",
  "clinica_chang_e2e_test",
  "clinica_chang_ddl_test",
]);

/** Naming pattern for linked-worktree disposable test databases. */
export const WORKTREE_TEST_DB_PATTERN = /^clinica_chang_[a-z0-9_]+_(test|e2e_test|ddl_test)$/;

const SAFE_IDENTIFIER_PATTERN = /^[a-z0-9_]+$/;

/**
 * @param {readonly string[]} argv
 * @returns {{ apply: boolean; force: boolean; help: boolean }}
 */
export function parseCliArgs(argv) {
  let apply = false;
  let force = false;
  let help = false;

  for (const arg of argv) {
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (force && !apply) {
    throw new Error("--force requires --apply.");
  }

  return { apply, force, help };
}

/**
 * Host and database a connection URL really reaches, read the way `pg` reads it.
 *
 * @param {string} databaseUrl
 * @returns {{ host: string | null; port: string | null; database: string | null }}
 */
export function connectionTarget(databaseUrl) {
  const { host, port, database } = parseConnectionString(databaseUrl);
  return { host: host ?? null, port: port ?? null, database: database ?? null };
}

/**
 * True only for local PostgreSQL URLs pointing at a disposable (`*_test` or `*_dev`) database,
 * matching `isDisposableDatabaseUrl` in `src/db/disposable-database.ts`.
 *
 * @param {string} databaseUrl
 * @returns {boolean}
 */
export function isLocalDisposableServerUrl(databaseUrl) {
  let target;
  try {
    target = connectionTarget(databaseUrl);
  } catch {
    return false;
  }
  const { host, database } = target;
  const isLocal = host !== null && (LOCAL_HOSTS.has(host) || host.startsWith("/"));
  return isLocal && database !== null && /_(dev|test)$/.test(database);
}

/**
 * Formats host and port without credentials for safe operator logs.
 *
 * @param {string} databaseUrl
 * @returns {string}
 */
export function formatSafeTarget(databaseUrl) {
  const { host, port } = connectionTarget(databaseUrl);
  if (host === null) return "unknown";
  if (host.startsWith("/")) return host;
  return port !== null ? `${host}:${port}` : host;
}

/**
 * @param {readonly (string | undefined)[]} values
 * @returns {string | undefined}
 */
function firstNonEmpty(...values) {
  return values.find((value) => value !== undefined && value.length > 0);
}

/**
 * Resolves the local PostgreSQL connection URL using the same precedence as
 * `src/test/test-database.ts`.
 *
 * @param {{
 *   processEnv: Readonly<Record<string, string | undefined>>;
 *   worktreeEnvFile: Readonly<Record<string, string | undefined>>;
 *   mainEnvFile: Readonly<Record<string, string | undefined>>;
 * }} context
 * @returns {string}
 */
export function resolveServerUrl(context) {
  const serverUrl = firstNonEmpty(
    context.processEnv.DATABASE_URL_TEST,
    context.worktreeEnvFile.DATABASE_URL_TEST,
    context.processEnv.DATABASE_URL,
    context.worktreeEnvFile.DATABASE_URL,
    context.mainEnvFile.DATABASE_URL_TEST,
    context.mainEnvFile.DATABASE_URL,
  );
  if (serverUrl === undefined) {
    throw new Error(
      "Configure DATABASE_URL_TEST or DATABASE_URL (environment or the main checkout's .env) before cleaning test databases.",
    );
  }
  return serverUrl;
}

/**
 * Reads a simple `KEY=VALUE` `.env` file, matching `src/test/test-database.ts`.
 *
 * @param {string} directory
 * @returns {Record<string, string>}
 */
export function readEnvFile(directory) {
  const envPath = path.resolve(directory, ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  /** @type {Record<string, string>} */
  const parsed = {};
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

/**
 * Parses `git worktree list --porcelain` into absolute worktree paths.
 *
 * @param {string} porcelainOutput
 * @returns {string[]}
 */
export function parseWorktreeListPorcelain(porcelainOutput) {
  /** @type {string[]} */
  const worktrees = [];
  for (const rawLine of porcelainOutput.split(/\r?\n/)) {
    if (rawLine.startsWith("worktree ")) {
      const worktreePath = rawLine.slice("worktree ".length).trim();
      if (worktreePath.length > 0) {
        worktrees.push(path.resolve(worktreePath));
      }
    }
  }
  return worktrees;
}

/**
 * Computes the three disposable database names (`_test`, `_e2e_test`, `_ddl_test`) owned by a
 * linked worktree, matching `src/test/test-database.ts`, `src/test/e2e-environment.ts`, and
 * `src/test/ddl-lane.ts`.
 *
 * @param {string} worktreeRoot
 * @returns {readonly [string, string, string]}
 */
export function worktreeDatabaseNames(worktreeRoot) {
  const resolvedRoot = path.resolve(worktreeRoot);
  const slug = path
    .basename(resolvedRoot)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/_+$/, "");
  const hash = createHash("sha256").update(resolvedRoot).digest("hex").slice(0, 8);
  const stem = `${DATABASE_PREFIX}${slug.length > 0 ? `${slug}_` : ""}${hash}`;
  return [`${stem}_test`, `${stem}_e2e_test`, `${stem}_ddl_test`];
}

/**
 * True only for database names matching the linked-worktree test DB pattern and not reserved by
 * the main checkout.
 *
 * @param {string} databaseName
 * @returns {boolean}
 */
export function isWorktreeTestDatabaseName(databaseName) {
  if (PROTECTED_MAIN_DATABASES.has(databaseName)) {
    return false;
  }
  return WORKTREE_TEST_DB_PATTERN.test(databaseName);
}

/**
 * Classifies server databases into orphans eligible for deletion, protected/active databases to
 * skip, and unrelated databases ignored entirely.
 *
 * @param {readonly string[]} serverDatabases
 * @param {readonly string[]} activeWorktrees
 * @returns {{
 *   orphans: string[];
 *   skipped: Array<{ name: string; reason: string }>;
 *   ignored: string[];
 *   protectedNames: Set<string>;
 * }}
 */
export function classifyDatabases(serverDatabases, activeWorktrees) {
  /** @type {Map<string, string>} */
  const activeByDb = new Map();
  for (const worktreePath of activeWorktrees) {
    for (const dbName of worktreeDatabaseNames(worktreePath)) {
      activeByDb.set(dbName, worktreePath);
    }
  }

  /** @type {Set<string>} */
  const protectedNames = new Set([...PROTECTED_MAIN_DATABASES, ...activeByDb.keys()]);
  /** @type {string[]} */
  const orphans = [];
  /** @type {Array<{ name: string; reason: string }>} */
  const skipped = [];
  /** @type {string[]} */
  const ignored = [];

  for (const name of [...serverDatabases].sort()) {
    if (PROTECTED_MAIN_DATABASES.has(name)) {
      skipped.push({ name, reason: "main checkout test database" });
    } else if (activeByDb.has(name)) {
      const wtPath = activeByDb.get(name) ?? "";
      skipped.push({ name, reason: `active worktree (${path.basename(wtPath)})` });
    } else if (isWorktreeTestDatabaseName(name)) {
      orphans.push(name);
    } else if (name === "clinica_chang" || name.startsWith(DATABASE_PREFIX)) {
      skipped.push({ name, reason: "non-worktree database" });
    } else {
      ignored.push(name);
    }
  }

  return { orphans, skipped, ignored, protectedNames };
}

/**
 * Final defense-in-depth guard executed immediately before any `DROP DATABASE`.
 *
 * @param {string} databaseName
 * @param {string} serverUrl
 * @param {ReadonlySet<string>} protectedNames
 */
export function assertSafeToDrop(databaseName, serverUrl, protectedNames) {
  if (!isLocalDisposableServerUrl(serverUrl)) {
    throw new Error(
      "Refusing to drop databases: the server URL must be local and target a *_test or *_dev database.",
    );
  }
  if (
    !SAFE_IDENTIFIER_PATTERN.test(databaseName) ||
    !isWorktreeTestDatabaseName(databaseName) ||
    protectedNames.has(databaseName)
  ) {
    throw new Error(`Refusing to drop protected or non-worktree database "${databaseName}".`);
  }
}

/**
 * @param {string} databaseUrl
 * @returns {string}
 */
export function toMaintenanceUrl(databaseUrl) {
  const maintenance = new URL(databaseUrl);
  maintenance.pathname = "/postgres";
  return maintenance.toString();
}

/**
 * @param {unknown} error
 * @returns {string | undefined}
 */
function errorCode(error) {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = /** @type {{ code: unknown }} */ (error).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * @typedef {{
 *   query: (text: string, values?: readonly unknown[]) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>;
 * }} QueryClient
 */

/**
 * @typedef {{
 *   database: string;
 *   status: "would_drop" | "dropped" | "refused_active_connections";
 *   activeConnections?: number;
 *   idleConnections?: number;
 *   terminatedIdle?: number;
 *   forced?: boolean;
 * }} DropOutcome
 */

/**
 * Executes the dry-run or `--apply` cleanup flow against an already-connected maintenance client.
 *
 * @param {{
 *   client: QueryClient;
 *   serverUrl: string;
 *   activeWorktrees: readonly string[];
 *   apply: boolean;
 *   force: boolean;
 * }} options
 * @returns {Promise<{
 *   orphans: string[];
 *   skipped: Array<{ name: string; reason: string }>;
 *   outcomes: DropOutcome[];
 * }>}
 */
export async function cleanTestDatabases(options) {
  const { client, serverUrl, activeWorktrees, apply, force } = options;

  if (!isLocalDisposableServerUrl(serverUrl)) {
    throw new Error(
      "Refusing to clean test databases: the server URL must be local and target a *_test or *_dev database.",
    );
  }
  if (force && !apply) {
    throw new Error("--force requires --apply.");
  }

  const dbRows = await client.query(
    "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname",
  );
  const serverDatabases = dbRows.rows
    .map((row) => row.datname)
    .filter((name) => typeof name === "string");

  const { orphans, skipped, protectedNames } = classifyDatabases(serverDatabases, activeWorktrees);

  /** @type {DropOutcome[]} */
  const outcomes = [];

  for (const dbName of orphans) {
    if (!apply) {
      outcomes.push({ database: dbName, status: "would_drop" });
      continue;
    }

    assertSafeToDrop(dbName, serverUrl, protectedNames);

    if (force) {
      await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      outcomes.push({ database: dbName, status: "dropped", forced: true });
      continue;
    }

    const activity = await client.query(
      "SELECT pid, state FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [dbName],
    );
    const idleCount = activity.rows.filter((row) => row.state === "idle").length;
    const activeCount = activity.rows.length - idleCount;

    if (activeCount > 0) {
      outcomes.push({
        database: dbName,
        status: "refused_active_connections",
        activeConnections: activeCount,
        idleConnections: idleCount,
      });
      continue;
    }

    if (idleCount > 0) {
      await client.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid() AND state = 'idle'",
        [dbName],
      );
    }

    try {
      await client.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      outcomes.push({
        database: dbName,
        status: "dropped",
        terminatedIdle: idleCount,
        forced: false,
      });
    } catch (error) {
      if (errorCode(error) === OBJECT_IN_USE) {
        outcomes.push({
          database: dbName,
          status: "refused_active_connections",
          activeConnections: 1,
          idleConnections: 0,
        });
      } else {
        throw error;
      }
    }
  }

  return { orphans, skipped, outcomes };
}
