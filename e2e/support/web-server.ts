import { createHash } from "node:crypto";
import type { E2eEnvironment } from "../../src/test/e2e-environment";

/** What the web server of one worktree's E2E run needs to know. */
export type E2eWebServerTarget = Pick<
  E2eEnvironment,
  "databaseUrl" | "appDatabaseUrl" | "port" | "serverLogPath"
>;

/** Own build folder, so a `pnpm dev` or `pnpm build` in the same checkout keeps its `.next`. */
export const E2E_DIST_DIR = ".next-e2e";

/** POSIX single-quoting, so a URL or path reaches the shell verbatim. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * The E2E web server: wait for a whole clinic day, build the app for production, recreate and
 * seed the database as its owner, then serve the build as the application role, so Row-Level
 * Security isolates the clinics as in production.
 *
 * It serves `next start`, not `next dev`: the dev server compiles each route on its first request
 * and holds every request in flight while it does. On a machine busy with other worktrees' suites
 * a compile takes 10 to 20 s, so a page's API call outlived the 20 s assertion timeout with no
 * error anywhere (wiki environment/e2e-dev-server-compile-stalls). The build is what production
 * serves: one module cache, so one pool bounded by `DATABASE_POOL_MAX`.
 */
export function e2eWebServerCommand(target: E2eWebServerTarget): string {
  // `E2E_SERVER_LOG=path` appends the server's stdout and stderr to that file (a 500's route and
  // SQLSTATE, as the API handler logs them). Without it stdout is dropped and stderr shown.
  const serverLogRedirect =
    target.serverLogPath === null ? "" : ` >> ${shellQuote(target.serverLogPath)} 2>&1`;
  return [
    "pnpm exec tsx e2e/wait-for-whole-clinic-day.ts",
    // Lint is `pnpm verify`'s job; the build still type-checks.
    "pnpm exec next build --no-lint",
    "pnpm exec tsx e2e/prepare-database.ts",
    "pnpm exec tsx src/db/seed.ts",
    // Like the production entrypoint, the web server never holds the owner's URL.
    `env -u MIGRATION_DATABASE_URL DATABASE_URL=${shellQuote(target.appDatabaseUrl)} pnpm exec next start --port ${String(target.port)}${serverLogRedirect}`,
  ].join(" && ");
}

/**
 * A fixed 32-byte key per purpose, for the disposable E2E database only. The seed (a dev-mode
 * script) and the production server must encrypt with the same key, and production refuses to
 * start without one.
 */
function e2eOnlyKey(purpose: string): string {
  return createHash("sha256").update(`curadesk-e2e-only:${purpose}`, "utf8").digest("hex");
}

/**
 * The environment of every step of the web server command. `NODE_ENV` is left to each tool:
 * `next build` and `next start` run in production, the seed in development (it refuses the
 * demo accounts in production).
 */
export function e2eWebServerEnv(target: E2eWebServerTarget): Record<string, string> {
  return {
    DATABASE_URL: target.databaseUrl,
    // The seed prefers the owner's MIGRATION_DATABASE_URL: pin it here too, so one exported in
    // the shell can never send the E2E seed to another database.
    MIGRATION_DATABASE_URL: target.databaseUrl,
    APP_TIMEZONE: "America/Bahia",
    // Several worktrees run their E2E at once on one PostgreSQL: keep each server's pool small (env/03).
    DATABASE_POOL_MAX: "4",
    MFA_ENCRYPTION_KEY: e2eOnlyKey("mfa"),
    PSYCHOLOGY_ENCRYPTION_KEY: e2eOnlyKey("psychology"),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_DIST_DIR: E2E_DIST_DIR,
  };
}
