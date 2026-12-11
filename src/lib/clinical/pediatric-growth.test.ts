import { describe, expect, it } from "vitest";
import * as who from "./calculators/who-growth";
import {
  assessPediatricGrowth,
  formatAgeDaysPtBr,
  formatPercentilePtBr,
  formatZScorePtBr,
} from "./pediatric-growth";
import type { PediatricGrowthInput } from "./pediatric-growth";

const NO_MEASUREMENTS = { weightKg: null, lengthHeightCm: null, headCircumferenceCm: null };
const TERM = { weeks: 39, days: 0 };

function input(overrides: Partial<PediatricGrowthInput>): PediatricGrowthInput {
  return { sex: "MALE", chronologicalAgeDays: 0, birth: TERM, position: null, measurements: NO_MEASUREMENTS, ...overrides };
}

function zOf(assessment: ReturnType<typeof assessPediatricGrowth>, indicator: string): number {
  const row = assessment.rows.find((candidate) => candidate.indicator === indicator);
  if (row?.result.status !== "OK") throw new Error(`no z-score for ${indicator}`);
  return row.result.zScore;
}

/** Medians below are the SD0 column of the WHO published tables (boys). */
describe("assessPediatricGrowth (spec 04, ticket 09; pending clinical validation)", () => {
  it("reads the WHO median as z = 0 and P50", () => {
    const assessment = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 730, measurements: { weightKg: 12.148, lengthHeightCm: 87.802, headCircumferenceCm: 48.249 } }),
    );
    expect(zOf(assessment, "WEIGHT_FOR_AGE")).toBeCloseTo(0, 2);
    expect(zOf(assessment, "LENGTH_HEIGHT_FOR_AGE")).toBeCloseTo(0, 2);
    expect(zOf(assessment, "HEAD_CIRCUMFERENCE_FOR_AGE")).toBeCloseTo(0, 2);
    expect(assessment.rows.map((row) => row.indicator)).toEqual([
      "WEIGHT_FOR_AGE",
      "LENGTH_HEIGHT_FOR_AGE",
      "BMI_FOR_AGE",
      "HEAD_CIRCUMFERENCE_FOR_AGE",
    ]);
  });

  it("adds 0.7 cm to a child under two measured standing, and takes it from one over two measured lying", () => {
    const standing = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 730, position: "STANDING", measurements: { ...NO_MEASUREMENTS, lengthHeightCm: 87.102 } }),
    );
    expect(standing.rows[0]).toMatchObject({ value: 87.802, adjusted: true });
    expect(zOf(standing, "LENGTH_HEIGHT_FOR_AGE")).toBeCloseTo(0, 2);

    const lying = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 731, position: "RECUMBENT", measurements: { ...NO_MEASUREMENTS, lengthHeightCm: 87.83 } }),
    );
    expect(zOf(lying, "LENGTH_HEIGHT_FOR_AGE")).toBeCloseTo(0, 2);

    const expected = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 731, position: "STANDING", measurements: { ...NO_MEASUREMENTS, lengthHeightCm: 87.13 } }),
    );
    expect(expected.rows[0]).toMatchObject({ value: 87.13, adjusted: false });
  });

  it("reads a preterm child at the corrected age up to two years, and at the chronological age after", () => {
    const preterm = { weeks: 30, days: 0 };
    const atTerm = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 70, birth: preterm, measurements: { ...NO_MEASUREMENTS, weightKg: 3.346 } }),
    );
    expect(atTerm.age).toEqual({
      chronologicalAgeDays: 70,
      ageDays: 0,
      corrected: { correctedAgeDays: 0, prematurityDays: 70 },
    });
    expect(zOf(atTerm, "WEIGHT_FOR_AGE")).toBeCloseTo(0, 2);

    const afterTwo = assessPediatricGrowth(who, input({ chronologicalAgeDays: 800, birth: preterm }));
    expect(afterTwo.age).toEqual({ chronologicalAgeDays: 800, ageDays: 800, corrected: null });
    expect(assessPediatricGrowth(who, input({ chronologicalAgeDays: 70, birth: TERM })).age.corrected).toBeNull();
  });

  it("leaves out the head circumference after the second birthday", () => {
    const assessment = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 731, measurements: { ...NO_MEASUREMENTS, headCircumferenceCm: 48.254 } }),
    );
    expect(assessment.rows).toEqual([]);
  });

  it("answers out of range rather than extrapolating", () => {
    const assessment = assessPediatricGrowth(
      who,
      input({ chronologicalAgeDays: 30, measurements: { ...NO_MEASUREMENTS, weightKg: 40 } }),
    );
    expect(assessment.rows[0]?.result).toEqual({ status: "OUT_OF_RANGE" });
  });

  it.each([
    [0, "0 dias"],
    [1, "1 dia"],
    [45, "1 mês e 14 dias"],
    [61, "2 meses"],
    [400, "1 ano e 1 mês"],
    [3 * 365 + 1, "3 anos"],
    [2200, "6 anos"],
  ])("writes %i days of age as %s", (days, text) => {
    expect(formatAgeDaysPtBr(days)).toBe(text);
  });

  it("writes z-scores and percentiles in pt-BR", () => {
    expect(formatZScorePtBr(-1.234)).toBe("−1,23");
    expect(formatZScorePtBr(0.001)).toBe("0,00");
    expect(formatZScorePtBr(-0.001)).toBe("0,00");
    expect(formatPercentilePtBr(50.2)).toBe("P50");
    expect(formatPercentilePtBr(2.27)).toBe("P2,3");
    expect(formatPercentilePtBr(0.05)).toBe("< P0,1");
    expect(formatPercentilePtBr(99.95)).toBe("> P99,9");
  });
});
