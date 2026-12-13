import { defineConfig, devices } from "@playwright/test";
import { E2E_RUN_BUDGET_MS, waitForWholeClinicDay } from "./e2e/support/clinic-day";
import { resolveE2eEnvironment } from "./src/test/e2e-environment";
import { loadTestDatabaseContext } from "./src/test/test-database";

// Each worktree gets its own disposable database and app port, so E2E runs never collide.
const e2e = resolveE2eEnvironment(loadTestDatabaseContext(process.cwd(), process.env));
const isCi = process.env.CI !== undefined && process.env.CI.length > 0;

/** POSIX single-quoting, so the URL reaches `next dev` verbatim. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

// `E2E_SERVER_LOG=path` appends the app server's stdout and stderr to that file (investigating a
// 500: the route and SQLSTATE the API handler logs). Without it stdout is dropped, stderr shown.
const serverLogRedirect =
  e2e.serverLogPath === null ? "" : ` >> ${shellQuote(e2e.serverLogPath)} 2>&1`;

// A run that could cross midnight in America/Bahia waits for the next day before seeding
// (`e2e/wait-for-whole-clinic-day.ts`): the server gets that long on top of its own start-up.
// The extra minute of budget covers the script deciding to wait a moment after this config.
const clinicDayWaitMs = waitForWholeClinicDay(new Date(), E2E_RUN_BUDGET_MS + 60_000);

export default defineConfig({
  testDir: "./e2e",
  // `*.test.ts` under e2e/ are Vitest unit tests of the E2E helpers.
  testMatch: "**/*.spec.ts",
  // A canary worktree under .claude/worktrees/ keeps writing for the whole run (wiki
  // environment/main-checkout-e2e-tailwind-scan): a watcher that leaks outside src/ fails here.
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCi,
  retries: 0,
  reporter: isCi ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: e2e.baseUrl,
    locale: "pt-BR",
    timezoneId: "America/Bahia",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Recreate and seed the database as its owner first, then serve the app on this worktree's
    // port as the application role, so Row-Level Security isolates the clinics as in production.
    command: [
      "pnpm exec tsx e2e/wait-for-whole-clinic-day.ts",
      "pnpm exec tsx e2e/prepare-database.ts",
      "pnpm exec tsx src/db/seed.ts",
      // Like the production entrypoint, the web server never holds the owner's URL.
      `env -u MIGRATION_DATABASE_URL DATABASE_URL=${shellQuote(e2e.appDatabaseUrl)} pnpm exec next dev --port ${e2e.port}${serverLogRedirect}`,
    ].join(" && "),
    url: `${e2e.baseUrl}/api/health`,
    reuseExistingServer: false,
    timeout: 240_000 + clinicDayWaitMs,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      DATABASE_URL: e2e.databaseUrl,
      // The seed prefers the owner's MIGRATION_DATABASE_URL: pin it here too, so one exported in
      // the shell can never send the E2E seed to another database.
      MIGRATION_DATABASE_URL: e2e.databaseUrl,
      APP_TIMEZONE: "America/Bahia",
      // Several worktrees run their E2E at once on one PostgreSQL: keep each server's pool small (env/03).
      DATABASE_POOL_MAX: "4",
      NEXT_TELEMETRY_DISABLED: "1",
      // Own build folder, so a `pnpm dev` in the same checkout keeps its `.next` intact.
      NEXT_DIST_DIR: ".next-e2e",
    },
  },
});
