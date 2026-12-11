import { describe, expect, it } from "vitest";
import { correctedAge } from "./corrected-age";

const weeks = (w: number, d = 0): number => w * 7 + d;

describe("correctedAge", () => {
  it.each([
    // Corrected age = chronological age − (40 weeks − gestational age at birth).
    { ga: weeks(32), chronological: 120, corrected: 64, prematurity: 56 },
    { ga: weeks(36, 6), chronological: 30, corrected: 8, prematurity: 22 },
    { ga: weeks(28, 3), chronological: 365, corrected: 284, prematurity: 81 },
    { ga: weeks(24), chronological: 730, corrected: 618, prematurity: 112 },
    { ga: weeks(22), chronological: 200, corrected: 74, prematurity: 126 },
  ])(
    "born at $ga days of gestation, $chronological days old: corrected age $corrected days",
    ({ ga, chronological, corrected, prematurity }) => {
      expect(correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: chronological })).toEqual({
        kind: "CORRECTED",
        correctedAgeDays: corrected,
        prematurityDays: prematurity,
      });
    },
  );

  it.each([weeks(37), weeks(37, 1), weeks(40), weeks(42, 6)])("does not apply to a birth at %i days (≥ 37 weeks)", (ga) => {
    expect(correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: 100 })).toEqual({
      kind: "NOT_APPLICABLE",
      reason: "TERM_BIRTH",
    });
  });

  it("applies up to 730 days of chronological age and not from the second birthday (731 days)", () => {
    expect(correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 730 }).kind).toBe("CORRECTED");
    expect(correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 731 })).toEqual({
      kind: "NOT_APPLICABLE",
      reason: "OVER_TWO_YEARS",
    });
  });

  it("refuses an age before term-equivalent age, where the WHO curves do not apply", () => {
    expect(correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 69 })).toEqual({
      kind: "NOT_APPLICABLE",
      reason: "BEFORE_TERM_EQUIVALENT_AGE",
    });
    expect(correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 70 })).toEqual({
      kind: "CORRECTED",
      correctedAgeDays: 0,
      prematurityDays: 70,
    });
  });

  it.each([
    { ga: weeks(21, 6), chronological: 100 },
    { ga: weeks(45), chronological: 100 },
    { ga: 200.5, chronological: 100 },
    { ga: weeks(30), chronological: -1 },
    { ga: weeks(30), chronological: 100.5 },
    { ga: Number.NaN, chronological: 100 },
  ])("rejects gestational age $ga with chronological age $chronological as invalid", ({ ga, chronological }) => {
    expect(correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: chronological })).toEqual({
      kind: "NOT_APPLICABLE",
      reason: "INVALID_INPUT",
    });
  });
});
