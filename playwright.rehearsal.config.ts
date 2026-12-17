import { defineConfig, devices } from "@playwright/test";
import { readRehearsalEnvironment } from "./e2e/rehearsal/rehearsal-env";

// The production rehearsal (docs/14), run by `pnpm rehearsal --base-url <url>`. It is not part of
// `pnpm test:e2e`: its files end in `.rehearsal.ts`, which the main config never matches, and it
// starts no server of its own.
const rehearsal = readRehearsalEnvironment();

export default defineConfig({
  testDir: "./e2e/rehearsal",
  testMatch: "**/*.rehearsal.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // One clinic day, a test per role hand-off would share state: one test with timed steps.
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["./e2e/rehearsal/markdown-report.ts"]],
  outputDir: "test-results/rehearsal",
  use: {
    baseURL: rehearsal.baseUrl,
    locale: "pt-BR",
    timezoneId: "America/Bahia",
    // A missing control fails its step in seconds instead of holding the run to the test timeout.
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    // Traces and screenshots would hold the fake patients and the session cookies: none are kept.
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
