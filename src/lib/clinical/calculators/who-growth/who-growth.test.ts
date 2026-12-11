import { describe, expect, it } from "vitest";
import { PUBLISHED_WHO_ROWS, type PublishedWhoRow } from "./who-growth-published-values";
import {
  assessGrowth,
  growthPercentileCurves,
  WHO_GROWTH_TABLE_SOURCES,
  type GrowthAssessment,
  type GrowthInput,
} from "./who-growth";

/**
 * The monthly 2007 reference is checked at the whole day nearest each month, so its published
 * values carry a little interpolation; the daily 2006 standards are checked at their exact row.
 */
function tolerance(row: PublishedWhoRow, standards: number, reference: number): number {
  return row.reference === "WHO_CHILD_GROWTH_STANDARDS_2006" ? standards : reference;
}

function assessed(input: GrowthInput): GrowthAssessment {
  const result = assessGrowth(input);
  if (result.status !== "OK")
    throw new Error(`expected OK, got ${result.status} on ${result.input}`);
  return result.value;
}

const RESTRICTED_INDICATORS = new Set(["WEIGHT_FOR_AGE", "BMI_FOR_AGE"]);

const UNITS: Readonly<Record<GrowthInput["indicator"], string>> = {
  WEIGHT_FOR_AGE: "kg",
  LENGTH_HEIGHT_FOR_AGE: "cm",
  BMI_FOR_AGE: "kg/m2",
  HEAD_CIRCUMFERENCE_FOR_AGE: "cm",
};

describe("assessGrowth against the WHO published z-score tables", () => {
  it.each(PUBLISHED_WHO_ROWS)(
    "$indicator $sex $row: the published SD values give their z-score",
    (row) => {
      const [, sd3neg, sd2neg, sd0, sd2, sd3] = row.sd;
      const expectations: ReadonlyArray<readonly [number, number]> = [
        [sd3neg, -3],
        [sd2neg, -2],
        [sd0, 0],
        [sd2, 2],
        [sd3, 3],
      ];
      for (const [value, expectedZ] of expectations) {
        const result = assessed({
          indicator: row.indicator,
          sex: row.sex,
          ageDays: row.ageDays,
          value,
        });
        expect(result.reference).toBe(row.reference);
        expect(Math.abs(result.zScore - expectedZ)).toBeLessThan(tolerance(row, 0.005, 0.01));
      }
    },
  );

  it.each(PUBLISHED_WHO_ROWS)(
    "$indicator $sex $row: the published P3–P97 values give their percentile",
    (row) => {
      const expected = [3, 15, 50, 85, 97];
      row.p.forEach((value, i) => {
        const result = assessed({
          indicator: row.indicator,
          sex: row.sex,
          ageDays: row.ageDays,
          value,
        });
        expect(Math.abs(result.percentile - (expected[i] ?? Number.NaN))).toBeLessThan(0.1);
      });
    },
  );

  it.each(PUBLISHED_WHO_ROWS)(
    "$indicator $sex $row: beyond ±3 SD follows the published SD3–SD4 spacing",
    (row) => {
      const [sd4neg, sd3neg, , , , sd3, sd4] = row.sd;
      const above = assessed({
        indicator: row.indicator,
        sex: row.sex,
        ageDays: row.ageDays,
        value: (sd3 + sd4) / 2,
      });
      const below = assessed({
        indicator: row.indicator,
        sex: row.sex,
        ageDays: row.ageDays,
        value: (sd3neg + sd4neg) / 2,
      });
      if (RESTRICTED_INDICATORS.has(row.indicator)) {
        // WHO restricted LMS: the SD3–SD4 distance is linear, so the midpoint is exactly 3.5.
        expect(Math.abs(above.zScore - 3.5)).toBeLessThan(tolerance(row, 0.005, 0.01));
        expect(Math.abs(below.zScore + 3.5)).toBeLessThan(tolerance(row, 0.005, 0.01));
      } else {
        expect(above.zScore).toBeGreaterThan(3);
        expect(above.zScore).toBeLessThan(4);
        expect(below.zScore).toBeLessThan(-3);
        expect(below.zScore).toBeGreaterThan(-4);
      }
    },
  );

  it.each(PUBLISHED_WHO_ROWS)(
    "$indicator $sex $row: a value past the published SD4 columns is out of range",
    (row) => {
      const [sd4neg, , , , , , sd4] = row.sd;
      const base = { indicator: row.indicator, sex: row.sex, ageDays: row.ageDays };
      for (const value of [sd4 * 1.01, sd4neg * 0.99]) {
        const result = assessGrowth({ ...base, value });
        if (result.status !== "OUT_OF_RANGE")
          throw new Error(`expected OUT_OF_RANGE, got ${result.status}`);
        expect(result.input).toBe("value");
        expect(result.unit).toBe(UNITS[row.indicator]);
        // The interval given is the published SD4 columns.
        expect(Math.abs(result.min - sd4neg)).toBeLessThan(tolerance(row, 0.002, 0.02));
        expect(Math.abs(result.max - sd4)).toBeLessThan(tolerance(row, 0.002, 0.02));
      }
    },
  );
});

describe("assessGrowth age limits", () => {
  it.each([
    { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", lastDay: 1856, value: 50 },
    { indicator: "WEIGHT_FOR_AGE", lastDay: 3652, value: 31 },
    { indicator: "LENGTH_HEIGHT_FOR_AGE", lastDay: 6939, value: 176 },
    { indicator: "BMI_FOR_AGE", lastDay: 6939, value: 21 },
  ] as const)(
    "$indicator is assessed on day $lastDay and out of range the day after",
    ({ indicator, lastDay, value }) => {
      expect(assessGrowth({ indicator, sex: "MALE", ageDays: lastDay, value }).status).toBe("OK");
      expect(assessGrowth({ indicator, sex: "MALE", ageDays: lastDay + 1, value })).toEqual({
        status: "OUT_OF_RANGE",
        input: "ageDays",
        min: 0,
        max: lastDay,
        unit: "d",
      });
    },
  );

  it("reads the same 85 cm as length before 731 days and as height from 731 days", () => {
    const length = assessed({
      indicator: "LENGTH_HEIGHT_FOR_AGE",
      sex: "MALE",
      ageDays: 730,
      value: 85,
    });
    const height = assessed({
      indicator: "LENGTH_HEIGHT_FOR_AGE",
      sex: "MALE",
      ageDays: 731,
      value: 85,
    });
    // Published medians: 87.802 cm (length, day 730) and 87.130 cm (height, day 731).
    expect(height.zScore - length.zScore).toBeGreaterThan(0.2);
  });

  it.each([
    { ageDays: -1, value: 3, input: "ageDays" },
    { ageDays: 10.5, value: 3, input: "ageDays" },
    { ageDays: Number.NaN, value: 3, input: "ageDays" },
    { ageDays: 10, value: 0, input: "value" },
    { ageDays: 10, value: -3, input: "value" },
    { ageDays: 10, value: Number.POSITIVE_INFINITY, input: "value" },
  ])("rejects age $ageDays with value $value as invalid $input", ({ ageDays, value, input }) => {
    expect(assessGrowth({ indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", ageDays, value })).toEqual({
      status: "INVALID_INPUT",
      input,
    });
  });

  it.each(["INTERSEX", "UNKNOWN"] as const)("has no table for sex %s", (sex) => {
    expect(assessGrowth({ indicator: "WEIGHT_FOR_AGE", sex, ageDays: 10, value: 3.5 })).toEqual({
      status: "INVALID_INPUT",
      input: "sex",
    });
  });
});

describe("growthPercentileCurves", () => {
  it.each(PUBLISHED_WHO_ROWS)(
    "$indicator $sex $row: matches the published P3, P15, P50, P85 and P97",
    (row) => {
      const [point] = growthPercentileCurves({
        indicator: row.indicator,
        sex: row.sex,
        fromAgeDays: row.ageDays,
        toAgeDays: row.ageDays,
        stepDays: 1,
      });
      expect(point?.reference).toBe(row.reference);
      const actual = [point?.p3, point?.p15, point?.p50, point?.p85, point?.p97];
      row.p.forEach((published, i) => {
        expect(Math.abs((actual[i] ?? Number.NaN) - published)).toBeLessThan(
          tolerance(row, 0.002, 0.02),
        );
      });
    },
  );

  it("steps through the range and always ends on the last requested day", () => {
    const points = growthPercentileCurves({
      indicator: "WEIGHT_FOR_AGE",
      sex: "FEMALE",
      fromAgeDays: 0,
      toAgeDays: 100,
      stepDays: 30,
    });
    expect(points.map((p) => p.ageDays)).toEqual([0, 30, 60, 90, 100]);
  });

  it("crosses from the 2006 standards to the 2007 reference after day 1856", () => {
    const points = growthPercentileCurves({
      indicator: "BMI_FOR_AGE",
      sex: "MALE",
      fromAgeDays: 1855,
      toAgeDays: 1858,
      stepDays: 1,
    });
    expect(points.map((p) => p.reference)).toEqual([
      "WHO_CHILD_GROWTH_STANDARDS_2006",
      "WHO_CHILD_GROWTH_STANDARDS_2006",
      "WHO_GROWTH_REFERENCE_2007",
      "WHO_GROWTH_REFERENCE_2007",
    ]);
  });

  it("leaves out ages past the table instead of extrapolating", () => {
    const points = growthPercentileCurves({
      indicator: "HEAD_CIRCUMFERENCE_FOR_AGE",
      sex: "FEMALE",
      fromAgeDays: 1850,
      toAgeDays: 2000,
      stepDays: 2,
    });
    expect(points.at(-1)?.ageDays).toBe(1856);
    expect(
      growthPercentileCurves({
        indicator: "WEIGHT_FOR_AGE",
        sex: "MALE",
        fromAgeDays: 4000,
        toAgeDays: 4100,
        stepDays: 10,
      }),
    ).toEqual([]);
  });

  it("rejects a reversed range or a step below one day", () => {
    const base = { indicator: "WEIGHT_FOR_AGE", sex: "MALE" } as const;
    expect(() =>
      growthPercentileCurves({ ...base, fromAgeDays: 10, toAgeDays: 5, stepDays: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      growthPercentileCurves({ ...base, fromAgeDays: 0, toAgeDays: 5, stepDays: 0 }),
    ).toThrow(RangeError);
  });
});

describe("WHO table provenance", () => {
  it("carries the source and the attribution notice of both tables", () => {
    expect(WHO_GROWTH_TABLE_SOURCES.map((s) => s.name)).toEqual([
      "WHO Child Growth Standards (2006)",
      "WHO Growth Reference 5-19 years (2007)",
    ]);
    for (const source of WHO_GROWTH_TABLE_SOURCES) {
      expect(source.attribution).toMatch(/World Health Organization/);
      expect(source.attribution).toMatch(/OD7/);
    }
  });
});
