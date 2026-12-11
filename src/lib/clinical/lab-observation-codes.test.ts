import { describe, expect, it } from "vitest";
import { BR_EXAMS_CATALOG } from "@/lib/catalogs/br-clinical-catalogs";
import { ADULT_FROM_DAYS, EXAM_CATALOG_PANELS, LAB_OBSERVATION_CODES, OBSERVATION_PANEL_SEEDS } from "./lab-observation-codes";
import { interpretObservation, selectDefaultRange } from "./lab-result-interpretation";
import type { ReferenceRangeRow } from "./lab-result-interpretation";
import { OBSERVATION_CODE_SEEDS } from "./observation-codes";

/** numeric(7, 2): the widest value the catalog and the observation columns hold. */
const NUMERIC_MAX = 99999.99;

describe("lab analytes and panels catalog (spec 04, D4)", () => {
  it("ships about forty LAB analytes with unique keys", () => {
    const codes = OBSERVATION_CODE_SEEDS.map((seed) => seed.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(LAB_OBSERVATION_CODES.length).toBeGreaterThanOrEqual(38);
    expect(LAB_OBSERVATION_CODES.every((seed) => seed.category === "LAB")).toBe(true);
  });

  it("gives every quantity a unit, a plausible range the columns hold, and ranges inside it", () => {
    for (const seed of LAB_OBSERVATION_CODES.filter((entry) => entry.valueType === "QUANTITY")) {
      expect(seed.ucum, seed.code).not.toBeNull();
      expect(seed.minPlausible, seed.code).not.toBeNull();
      expect(seed.maxPlausible ?? Infinity, seed.code).toBeLessThanOrEqual(NUMERIC_MAX);
      for (const range of seed.referenceRanges ?? []) {
        for (const bound of [range.low, range.high]) {
          if (bound !== null) {
            expect(bound, seed.code).toBeGreaterThanOrEqual(seed.minPlausible ?? -Infinity);
            expect(bound, seed.code).toBeLessThanOrEqual(seed.maxPlausible ?? Infinity);
          }
        }
        // Adult defaults only: a child gets the lab's own range.
        expect(range.ageFromDays, seed.code).toBe(ADULT_FROM_DAYS);
      }
    }
  });

  it("marks exactly the negative answer of each coded analyte as normal", () => {
    for (const seed of LAB_OBSERVATION_CODES.filter((entry) => entry.valueType === "CODED")) {
      expect(seed.answers?.filter((answer) => answer.normal === true).map((answer) => answer.code), seed.code).toEqual(["NEGATIVE"]);
    }
  });

  it("builds every panel from catalog analytes, and points catalog exams at existing panels", () => {
    const codes = new Set(LAB_OBSERVATION_CODES.map((seed) => seed.code));
    const panels = new Set(OBSERVATION_PANEL_SEEDS.map((panel) => panel.code));
    expect(panels.size).toBe(OBSERVATION_PANEL_SEEDS.length);
    for (const panel of OBSERVATION_PANEL_SEEDS) {
      expect(panel.members.length, panel.code).toBeGreaterThan(0);
      expect(panel.members.filter((member) => !codes.has(member)), panel.code).toEqual([]);
    }
    const examIds = new Set(BR_EXAMS_CATALOG.map((exam) => exam.id));
    for (const [examId, panelCode] of Object.entries(EXAM_CATALOG_PANELS)) {
      expect(examIds.has(examId), examId).toBe(true);
      expect(panels.has(panelCode), examId).toBe(true);
    }
    expect(EXAM_CATALOG_PANELS["exam-hemograma"]).toBe("CBC");
  });
});

describe("interpretObservation", () => {
  const quantity = { valueType: "QUANTITY", valueCode: null, answers: null } as const;

  it.each([
    [9.8, 12, 15.5, "LOW"],
    [12, 12, 15.5, "NORMAL"],
    [15.5, 12, 15.5, "NORMAL"],
    [16, 12, 15.5, "HIGH"],
    [250, null, 189, "HIGH"],
    [35, 40, null, "LOW"],
  ] as const)("reads %s against [%s, %s] as %s", (value, referenceLow, referenceHigh, expected) => {
    expect(interpretObservation({ ...quantity, value, referenceLow, referenceHigh })).toBe(expected);
  });

  it("has no interpretation without a range", () => {
    expect(interpretObservation({ ...quantity, value: 5, referenceLow: null, referenceHigh: null })).toBeNull();
  });

  it("reads a coded answer by the catalog's normal mark", () => {
    const answers = [
      { code: "NEGATIVE", labelPt: "Negativo", normal: true },
      { code: "POS1", labelPt: "+", normal: false },
    ];
    const coded = { valueType: "CODED", value: null, referenceLow: null, referenceHigh: null, answers } as const;
    expect(interpretObservation({ ...coded, valueCode: "NEGATIVE" })).toBe("NORMAL");
    expect(interpretObservation({ ...coded, valueCode: "POS1" })).toBe("ABNORMAL");
  });
});

describe("selectDefaultRange", () => {
  const rows: ReferenceRangeRow[] = [
    { biologicalSex: "MALE", ageFromDays: ADULT_FROM_DAYS, ageToDays: null, low: 13.5, high: 17.5, text: null },
    { biologicalSex: "FEMALE", ageFromDays: ADULT_FROM_DAYS, ageToDays: null, low: 12, high: 15.5, text: null },
  ];
  const adultDays = 40 * 365;

  it("picks the patient's sex among adult rows", () => {
    expect(selectDefaultRange(rows, { biologicalSex: "FEMALE", ageInDays: adultDays }, null)).toEqual({ low: 12, high: 15.5, text: null });
    expect(selectDefaultRange(rows, { biologicalSex: "MALE", ageInDays: adultDays }, null)).toEqual({ low: 13.5, high: 17.5, text: null });
  });

  it("gives no default to a child or to a sex the rows do not name", () => {
    expect(selectDefaultRange(rows, { biologicalSex: "FEMALE", ageInDays: 3 * 365 }, null)).toBeNull();
    expect(selectDefaultRange(rows, { biologicalSex: "UNKNOWN", ageInDays: adultDays }, null)).toBeNull();
  });

  it("falls back on the catalog default when the code has no rows", () => {
    expect(selectDefaultRange([], { biologicalSex: "MALE", ageInDays: null }, { low: 1, high: 2, text: null })).toEqual({ low: 1, high: 2, text: null });
  });
});
