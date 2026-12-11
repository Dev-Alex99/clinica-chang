import { describe, expect, it } from "vitest";

import {
  estimatedFetalWeightByHadlock,
  gestationalAgeByCombinedBiometry,
  gestationalAgeByCrownRumpLength,
  gestationalAgeByFetalBiometry,
  gestationalAgeByLmp,
} from "./obstetric-calculators";

describe("gestationalAgeByLmp (Naegele)", () => {
  it.each([
    // [LMP, reference date, weeks, days, EDD]
    ["2026-01-01", "2026-01-01", 0, 0, "2026-10-08"],
    ["2026-01-01", "2026-03-12", 10, 0, "2026-10-08"],
    ["2026-01-01", "2026-10-08", 40, 0, "2026-10-08"],
    // The EDD lands on a leap day.
    ["2023-05-25", "2024-02-29", 40, 0, "2024-02-29"],
    // The pregnancy spans 29 February 2024: 2024-02-01 → 2024-03-01 is 29 days.
    ["2024-02-01", "2024-03-01", 4, 1, "2024-11-07"],
    // Same calendar dates in a common year: 28 days.
    ["2025-02-01", "2025-03-01", 4, 0, "2025-11-08"],
  ])("LMP %s on %s is %iw%id with EDD %s", (lmp, referenceDate, weeks, days, edd) => {
    expect(gestationalAgeByLmp({ lmp, referenceDate })).toEqual({
      status: "OK",
      value: {
        gestationalAge: { totalDays: weeks * 7 + days, weeks, days },
        estimatedDueDate: edd,
      },
    });
  });

  it("rejects an LMP after the reference date as out of range", () => {
    expect(gestationalAgeByLmp({ lmp: "2026-03-13", referenceDate: "2026-03-12" })).toEqual({
      status: "OUT_OF_RANGE",
      input: "lmp",
      min: 0,
      max: 308,
      unit: "d",
    });
  });

  it("accepts 44w0d and rejects one day more", () => {
    expect(gestationalAgeByLmp({ lmp: "2025-05-08", referenceDate: "2026-03-12" })).toMatchObject({
      status: "OK",
      value: { gestationalAge: { totalDays: 308, weeks: 44, days: 0 } },
    });
    expect(gestationalAgeByLmp({ lmp: "2025-05-07", referenceDate: "2026-03-12" })).toMatchObject({
      status: "OUT_OF_RANGE",
      input: "lmp",
    });
  });

  it.each([["2026-02-30"], ["2026-13-01"], ["12/03/2026"], [""]])(
    "rejects the malformed date %j",
    (lmp) => {
      expect(gestationalAgeByLmp({ lmp, referenceDate: "2026-03-12" })).toEqual({
        status: "INVALID_INPUT",
        input: "lmp",
      });
    },
  );
});

describe("gestationalAgeByCrownRumpLength (Robinson)", () => {
  it.each([
    // NICE NG201 / BMUS 2009 anchors: CRL 45.0 mm = 11+2 and 84.0 mm = 14+1.
    [45, 11, 2],
    [84, 14, 1],
    [55, 12, 1],
    // Lower validity edge.
    [10, 7, 1],
  ])("CRL %d mm is %iw%id", (crownRumpLengthMm, weeks, days) => {
    expect(gestationalAgeByCrownRumpLength({ crownRumpLengthMm })).toEqual({
      status: "OK",
      value: { totalDays: weeks * 7 + days, weeks, days },
    });
  });

  it.each([[9.9], [84.1], [0]])(
    "answers out of range for CRL %d mm, never an extrapolated age",
    (crownRumpLengthMm) => {
      expect(gestationalAgeByCrownRumpLength({ crownRumpLengthMm })).toEqual({
        status: "OUT_OF_RANGE",
        input: "crownRumpLengthMm",
        min: 10,
        max: 84,
        unit: "mm",
      });
    },
  );

  it.each([[Number.NaN], [Number.POSITIVE_INFINITY]])(
    "rejects the non-finite CRL %d",
    (crownRumpLengthMm) => {
      expect(gestationalAgeByCrownRumpLength({ crownRumpLengthMm })).toEqual({
        status: "INVALID_INPUT",
        input: "crownRumpLengthMm",
      });
    },
  );
});

// Expected values are worked by hand from the published Hadlock coefficients (cm in, weeks out).
describe("gestationalAgeByFetalBiometry (Hadlock 1984)", () => {
  it.each([
    ["BPD", 50, 21, 1],
    ["BPD", 90, 36, 3],
    ["BPD", 24, 14, 0],
    ["BPD", 101, 41, 4],
    ["HC", 180, 20, 3],
    ["HC", 320, 36, 0],
    ["HC", 90, 14, 0],
    ["HC", 357, 41, 6],
    ["AC", 150, 20, 2],
    ["AC", 330, 36, 6],
    ["AC", 76, 14, 0],
    ["AC", 380, 42, 0],
    ["FL", 30, 19, 2],
    ["FL", 70, 35, 6],
    ["FL", 14, 14, 1],
    ["FL", 82, 42, 0],
  ] as const)("%s %d mm is %iw%id", (parameter, valueMm, weeks, days) => {
    expect(gestationalAgeByFetalBiometry({ parameter, valueMm })).toEqual({
      status: "OK",
      value: { totalDays: weeks * 7 + days, weeks, days },
    });
  });

  it.each([
    ["BPD", 23.9, 24, 101],
    ["BPD", 101.1, 24, 101],
    ["HC", 89.9, 90, 357],
    ["HC", 357.1, 90, 357],
    ["AC", 75.9, 76, 380],
    ["AC", 380.1, 76, 380],
    ["FL", 13.9, 14, 82],
    ["FL", 82.1, 14, 82],
  ] as const)("answers out of range for %s %d mm", (parameter, valueMm, min, max) => {
    expect(gestationalAgeByFetalBiometry({ parameter, valueMm })).toEqual({
      status: "OUT_OF_RANGE",
      input: "valueMm",
      min,
      max,
      unit: "mm",
    });
  });
});

describe("gestationalAgeByCombinedBiometry (Hadlock 1984, BPD + HC + AC + FL)", () => {
  it.each([
    [
      {
        biparietalDiameterMm: 90,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 70,
      },
      35,
      5,
    ],
    [
      {
        biparietalDiameterMm: 50,
        headCircumferenceMm: 180,
        abdominalCircumferenceMm: 150,
        femurLengthMm: 30,
      },
      20,
      0,
    ],
    [
      {
        biparietalDiameterMm: 24,
        headCircumferenceMm: 90,
        abdominalCircumferenceMm: 76,
        femurLengthMm: 14,
      },
      14,
      3,
    ],
    [
      {
        biparietalDiameterMm: 101,
        headCircumferenceMm: 357,
        abdominalCircumferenceMm: 380,
        femurLengthMm: 82,
      },
      41,
      4,
    ],
  ])("%o is %iw%id", (biometry, weeks, days) => {
    expect(gestationalAgeByCombinedBiometry(biometry)).toEqual({
      status: "OK",
      value: { totalDays: weeks * 7 + days, weeks, days },
    });
  });

  it("names the measurement outside its validity interval", () => {
    expect(
      gestationalAgeByCombinedBiometry({
        biparietalDiameterMm: 90,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 82.5,
      }),
    ).toEqual({ status: "OUT_OF_RANGE", input: "femurLengthMm", min: 14, max: 82, unit: "mm" });
  });
});

describe("estimatedFetalWeightByHadlock (Hadlock 1985, BPD + HC + AC + FL)", () => {
  it.each([
    [
      {
        biparietalDiameterMm: 90,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 70,
      },
      2820,
    ],
    [
      {
        biparietalDiameterMm: 75,
        headCircumferenceMm: 270,
        abdominalCircumferenceMm: 250,
        femurLengthMm: 55,
      },
      1358,
    ],
    [
      {
        biparietalDiameterMm: 95,
        headCircumferenceMm: 340,
        abdominalCircumferenceMm: 360,
        femurLengthMm: 75,
      },
      3759,
    ],
    [
      {
        biparietalDiameterMm: 50,
        headCircumferenceMm: 180,
        abdominalCircumferenceMm: 150,
        femurLengthMm: 30,
      },
      320,
    ],
  ])("%o weighs %i g", (biometry, grams) => {
    expect(estimatedFetalWeightByHadlock(biometry)).toEqual({ status: "OK", value: { grams } });
  });

  it.each([
    [
      {
        biparietalDiameterMm: 23,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 70,
      },
      "biparietalDiameterMm",
    ],
    [
      {
        biparietalDiameterMm: 90,
        headCircumferenceMm: 400,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 70,
      },
      "headCircumferenceMm",
    ],
    [
      {
        biparietalDiameterMm: 90,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 50,
        femurLengthMm: 70,
      },
      "abdominalCircumferenceMm",
    ],
    [
      {
        biparietalDiameterMm: 90,
        headCircumferenceMm: 320,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 0,
      },
      "femurLengthMm",
    ],
  ])("%o is out of range on %s, never an extrapolated weight", (biometry, input) => {
    expect(estimatedFetalWeightByHadlock(biometry)).toMatchObject({
      status: "OUT_OF_RANGE",
      input,
      unit: "mm",
    });
  });

  it("rejects a non-finite measurement", () => {
    expect(
      estimatedFetalWeightByHadlock({
        biparietalDiameterMm: 90,
        headCircumferenceMm: Number.NaN,
        abdominalCircumferenceMm: 320,
        femurLengthMm: 70,
      }),
    ).toEqual({ status: "INVALID_INPUT", input: "headCircumferenceMm" });
  });
});
