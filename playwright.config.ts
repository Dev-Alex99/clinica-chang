import { defineConfig, devices } from "@playwright/test";
import { E2E_RUN_BUDGET_MS, waitForWholeClinicDay } from "./e2e/support/clinic-day";
import { e2eWebServerCommand, e2eWebServerEnv } from "./e2e/support/web-server";
import { resolveE2eEnvironment } from "./src/test/e2e-environment";
import { loadTestDatabaseContext } from "./src/test/test-database";

// Each worktree gets its own disposable database and app port, so E2E runs never collide.
const e2e = resolveE2eEnvironment(loadTestDatabaseContext(process.cwd(), process.env));
const isCi = process.env.CI !== undefined && process.env.CI.length > 0;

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
    // Waits for a whole clinic day, builds for production, recreates and seeds the database, then
    // serves the build as the application role (`e2e/support/web-server.ts` says why not `next dev`).
    command: e2eWebServerCommand(e2e),
    url: `${e2e.baseUrl}/api/health`,
    reuseExistingServer: false,
    // The production build takes about a minute here, several on a busy machine.
    timeout: 480_000 + clinicDayWaitMs,
    stdout: "ignore",
    stderr: "pipe",
    env: e2eWebServerEnv(e2e),
  },
});
