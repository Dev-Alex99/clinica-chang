import {
  formatDateInClinicTimezone,
  parseClinicRangeBoundary,
} from "../../src/lib/appointments/appointment-schemas";

/**
 * Upper bound of one full `pnpm test:e2e`, from the seed to the last spec. The seed writes
 * "today's" visits (America/Bahia) and the specs check them against the server's "today": a run
 * that crosses midnight sees yesterday's consultations (the chart asks for an access reason).
 */
export const E2E_RUN_BUDGET_MS = 30 * 60_000;

/** Started this long after midnight, a run never races the clock's last instant of the day. */
const AFTER_MIDNIGHT_MS = 30_000;

/**
 * How long to wait before seeding so that a run of `runBudgetMs` started then stays inside one
 * clinic day (America/Bahia): 0 when it already does, else until just after the next midnight.
 */
export function waitForWholeClinicDay(now: Date, runBudgetMs: number): number {
  const endOfDay = parseClinicRangeBoundary(formatDateInClinicTimezone(now), "end");
  if (now.getTime() + runBudgetMs <= endOfDay.getTime()) {
    return 0;
  }
  return endOfDay.getTime() + 1 + AFTER_MIDNIGHT_MS - now.getTime();
}
