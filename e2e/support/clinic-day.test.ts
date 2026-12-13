import { describe, expect, it } from "vitest";
import { waitForWholeClinicDay } from "./clinic-day";

const MINUTE = 60_000;
const BUDGET = 45 * MINUTE;

/** A wall-clock instant in America/Bahia (UTC-03:00, no daylight saving). */
function bahia(localDateTime: string): Date {
  return new Date(`${localDateTime}-03:00`);
}

describe("waitForWholeClinicDay", () => {
  it("starts at once when the run ends before midnight in America/Bahia", () => {
    expect(waitForWholeClinicDay(bahia("2026-12-12T10:00:00"), BUDGET)).toBe(0);
    expect(waitForWholeClinicDay(bahia("2026-12-12T23:14:59"), BUDGET)).toBe(0);
  });

  it("at 23:59 waits until the next clinic day has begun, so seed and checks share a date", () => {
    const now = bahia("2026-12-12T23:59:00");
    const wait = waitForWholeClinicDay(now, BUDGET);
    const start = new Date(now.getTime() + wait);
    expect(start.getTime()).toBeGreaterThan(bahia("2026-12-13T00:00:00").getTime());
    expect(start.getTime()).toBeLessThanOrEqual(bahia("2026-12-13T00:01:00").getTime());
    expect(waitForWholeClinicDay(start, BUDGET)).toBe(0);
  });

  it("waits whenever the run would cross midnight, not only in its last minute", () => {
    const now = bahia("2026-12-12T23:50:00");
    expect(waitForWholeClinicDay(now, BUDGET)).toBeGreaterThan(10 * MINUTE);
  });

  it("does not depend on the machine's timezone: midnight UTC is 21:00 in Bahia", () => {
    expect(waitForWholeClinicDay(new Date("2026-12-13T00:00:00Z"), BUDGET)).toBe(0);
    expect(waitForWholeClinicDay(new Date("2026-12-13T02:50:00Z"), BUDGET)).toBeGreaterThan(0);
  });
});
