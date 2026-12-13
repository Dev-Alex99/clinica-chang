import { setTimeout as sleep } from "node:timers/promises";
import { E2E_RUN_BUDGET_MS, waitForWholeClinicDay } from "./support/clinic-day";

/**
 * First step of the E2E web server, before the seed: a run that could cross midnight in
 * America/Bahia waits for the next clinic day, so the seed's "today" is the specs' "today".
 */
async function main(): Promise<void> {
  const wait = waitForWholeClinicDay(new Date(), E2E_RUN_BUDGET_MS);
  if (wait > 0) {
    const minutes = String(Math.ceil(wait / 60_000));
    process.stderr.write(
      `E2E: the run could cross midnight in America/Bahia; seeding in ${minutes} min.\n`,
    );
    await sleep(wait);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `E2E clinic-day wait failed: ${error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exitCode = 1;
});
