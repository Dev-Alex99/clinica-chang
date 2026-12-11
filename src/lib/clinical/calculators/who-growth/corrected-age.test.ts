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
      expect(
        correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: chronological }),
      ).toEqual({
        status: "OK",
        value: { correctedAgeDays: corrected, prematurityDays: prematurity },
      });
    },
  );

  it.each([weeks(21, 6), weeks(37), weeks(37, 1), weeks(40), weeks(45)])(
    "refuses a birth at %i days of gestation (outside 22+0 to 36+6 weeks)",
    (ga) => {
      expect(correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: 100 })).toEqual({
        status: "OUT_OF_RANGE",
        input: "gestationalAgeAtBirthDays",
        min: weeks(22),
        max: weeks(36, 6),
        unit: "d",
      });
    },
  );

  it("applies up to 730 days of chronological age and not from the second birthday (731 days)", () => {
    expect(
      correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 730 }).status,
    ).toBe("OK");
    expect(
      correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 731 }),
    ).toEqual({
      status: "OUT_OF_RANGE",
      input: "chronologicalAgeDays",
      min: 70,
      max: 730,
      unit: "d",
    });
  });

  it("refuses an age before term-equivalent age, where the WHO curves do not apply", () => {
    expect(
      correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 69 }),
    ).toEqual({
      status: "OUT_OF_RANGE",
      input: "chronologicalAgeDays",
      min: 70,
      max: 730,
      unit: "d",
    });
    expect(
      correctedAge({ gestationalAgeAtBirthDays: weeks(30), chronologicalAgeDays: 70 }),
    ).toEqual({
      status: "OK",
      value: { correctedAgeDays: 0, prematurityDays: 70 },
    });
  });

  it.each([
    { ga: 200.5, chronological: 100, input: "gestationalAgeAtBirthDays" },
    { ga: Number.NaN, chronological: 100, input: "gestationalAgeAtBirthDays" },
    { ga: weeks(30), chronological: -1, input: "chronologicalAgeDays" },
    { ga: weeks(30), chronological: 100.5, input: "chronologicalAgeDays" },
  ])(
    "rejects gestational age $ga with chronological age $chronological as invalid $input",
    ({ ga, chronological, input }) => {
      expect(
        correctedAge({ gestationalAgeAtBirthDays: ga, chronologicalAgeDays: chronological }),
      ).toEqual({
        status: "INVALID_INPUT",
        input,
      });
    },
  );
});
