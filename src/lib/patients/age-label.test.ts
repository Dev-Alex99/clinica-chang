import { describe, expect, it } from "vitest";
import { formatAgeLabel } from "./age-label";

const NOON_IN_BAHIA = new Date("2026-12-10T15:00:00.000Z");

describe("formatAgeLabel", () => {
  it("counts whole years in the clinic timezone", () => {
    expect(formatAgeLabel("1984-06-01", NOON_IN_BAHIA)).toBe("42 anos");
    expect(formatAgeLabel("1984-12-11", NOON_IN_BAHIA)).toBe("41 anos");
    expect(formatAgeLabel("2025-12-10", NOON_IN_BAHIA)).toBe("1 ano");
  });

  it("counts months before the first birthday", () => {
    expect(formatAgeLabel("2026-05-20", NOON_IN_BAHIA)).toBe("6 meses");
    expect(formatAgeLabel("2026-11-01", NOON_IN_BAHIA)).toBe("1 mês");
  });

  it("counts days in the first month", () => {
    expect(formatAgeLabel("2026-12-01", NOON_IN_BAHIA)).toBe("9 dias");
    expect(formatAgeLabel("2026-12-09", NOON_IN_BAHIA)).toBe("1 dia");
  });
});
