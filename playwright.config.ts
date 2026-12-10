import { defineConfig, devices } from "@playwright/test";
import { resolveE2eEnvironment } from "./src/test/e2e-environment";
import { loadTestDatabaseContext } from "./src/test/test-database";

// Each worktree gets its own disposable database and app port, so E2E runs never collide.
const e2e = resolveE2eEnvironment(loadTestDatabaseContext(process.cwd(), process.env));
const isCi = process.env.CI !== undefined && process.env.CI.length > 0;

/** POSIX single-quoting, so the URL reaches `next dev` verbatim. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export default defineConfig({
  testDir: "./e2e",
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
      "pnpm exec tsx e2e/prepare-database.ts",
      "pnpm exec tsx src/db/seed.ts",
      `DATABASE_URL=${shellQuote(e2e.appDatabaseUrl)} pnpm exec next dev --port ${e2e.port}`,
    ].join(" && "),
    url: `${e2e.baseUrl}/api/health`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      DATABASE_URL: e2e.databaseUrl,
      APP_TIMEZONE: "America/Bahia",
      NEXT_TELEMETRY_DISABLED: "1",
      // Own build folder, so a `pnpm dev` in the same checkout keeps its `.next` intact.
      NEXT_DIST_DIR: ".next-e2e",
    },
  },
});
