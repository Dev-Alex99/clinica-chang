import { describe, expect, it } from "vitest";
import { formatLongDatePtBr, formatWeekdayPtBr } from "./dates";

// 2026-12-11 at 01:30 UTC is still Thursday the 10th in Bahia (UTC-3).
const lateThursdayInBahia = new Date("2026-12-11T01:30:00Z");
const fridayNoon = new Date("2026-12-11T15:00:00Z");

describe("formatLongDatePtBr", () => {
  it("writes the weekday and the date in lower case inside a sentence", () => {
    expect(formatLongDatePtBr(fridayNoon)).toBe("sexta-feira, 11 de dezembro");
  });

  it("capitalizes only the first letter when the date opens a sentence", () => {
    expect(formatLongDatePtBr(fridayNoon, "sentence-start")).toBe("Sexta-feira, 11 de dezembro");
  });

  it("uses the clinic's time zone, not the machine's", () => {
    expect(formatLongDatePtBr(lateThursdayInBahia)).toBe("quinta-feira, 10 de dezembro");
  });
});

describe("formatWeekdayPtBr", () => {
  it("writes the weekday alone, capitalized only at a sentence start", () => {
    expect(formatWeekdayPtBr(fridayNoon)).toBe("sexta-feira");
    expect(formatWeekdayPtBr(fridayNoon, "sentence-start")).toBe("Sexta-feira");
  });
});
