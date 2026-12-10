import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { resolveTestDatabaseUrl, type TestDatabaseContext } from "./test-database";

/** Where one worktree's Playwright run keeps its app and data. */
export interface E2eEnvironment {
  /** Disposable database the app under test runs against; recreated on every run. */
  databaseUrl: string;
  port: number;
  baseUrl: string;
}

const TEST_SUFFIX = "_test";
const E2E_SUFFIX = "_e2e_test";
const FIRST_PORT = 3100;
const PORT_RANGE = 900;
const MAX_TCP_PORT = 65_535;

function toE2eDatabaseUrl(testDatabaseUrl: string): string {
  const url = new URL(testDatabaseUrl);
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!name.endsWith(TEST_SUFFIX)) {
    throw new Error("The test database name must end in _test to derive the E2E database from it.");
  }
  url.pathname = `/${name.slice(0, -TEST_SUFFIX.length)}${E2E_SUFFIX}`;
  return url.toString();
}

function resolvePort(context: TestDatabaseContext): number {
  const explicit = context.processEnv.E2E_PORT;
  if (explicit !== undefined && explicit.length > 0) {
    const port = Number(explicit);
    if (!Number.isInteger(port) || port < 1 || port > MAX_TCP_PORT) {
      throw new Error("E2E_PORT must be a TCP port number between 1 and 65535.");
    }
    return port;
  }

  const hash = createHash("sha256").update(resolve(context.worktreeRoot)).digest();
  return FIRST_PORT + (hash.readUInt32BE(0) % PORT_RANGE);
}

/**
 * Picks the database and app port for this worktree's E2E run, so several worktrees can run
 * Playwright at once. The database sits next to the worktree's test database (`*_e2e_test`)
 * and the port is derived from the worktree path unless `E2E_PORT` is set.
 */
export function resolveE2eEnvironment(context: TestDatabaseContext): E2eEnvironment {
  const port = resolvePort(context);
  return {
    databaseUrl: toE2eDatabaseUrl(resolveTestDatabaseUrl(context)),
    port,
    baseUrl: `http://localhost:${port}`,
  };
}
