import { describe, expect, it } from "vitest";
import { VITAL_FLAG_LABELS, VITAL_FLAG_RULES, vitalFlagsOf } from "./vital-flags";

describe("VitalFlag thresholds (spec 03, D3; pending clinical validation)", () => {
  it("flags nothing for normal adult values", () => {
    expect(
      vitalFlagsOf({
        BP_SYSTOLIC: 120,
        BP_DIASTOLIC: 80,
        TEMPERATURE: 36.5,
        SPO2: 98,
        HEART_RATE: 72,
        CAPILLARY_GLUCOSE: 95,
      }),
    ).toEqual([]);
  });

  it.each([
    [{ BP_SYSTOLIC: 140, BP_DIASTOLIC: 80 }, ["BP_HIGH"]],
    [{ BP_SYSTOLIC: 130, BP_DIASTOLIC: 90 }, ["BP_HIGH"]],
    [{ BP_SYSTOLIC: 139, BP_DIASTOLIC: 89 }, []],
    [{ BP_SYSTOLIC: 89 }, ["BP_LOW"]],
    [{ BP_SYSTOLIC: 90 }, []],
    [{ TEMPERATURE: 37.8 }, ["FEVER"]],
    [{ TEMPERATURE: 37.7 }, []],
    [{ SPO2: 93 }, ["SPO2_LOW"]],
    [{ SPO2: 94 }, []],
    [{ HEART_RATE: 101 }, ["TACHYCARDIA"]],
    [{ HEART_RATE: 100 }, []],
    [{ CAPILLARY_GLUCOSE: 200 }, ["HYPERGLYCEMIA"]],
    [{ CAPILLARY_GLUCOSE: 199 }, []],
  ] as const)("%o gives %o", (values, flags) => {
    expect(vitalFlagsOf(values)).toEqual(flags);
  });

  it("lists several flags in the table's order", () => {
    expect(vitalFlagsOf({ HEART_RATE: 120, TEMPERATURE: 39, SPO2: 90, BP_SYSTOLIC: 85 })).toEqual([
      "BP_LOW",
      "FEVER",
      "SPO2_LOW",
      "TACHYCARDIA",
    ]);
  });

  it("marks every threshold as pending clinical validation and labels it in pt-BR", () => {
    for (const rule of VITAL_FLAG_RULES) {
      expect(rule.clinicalValidation).toBe("PENDING");
      expect(VITAL_FLAG_LABELS[rule.flag].length).toBeGreaterThan(0);
    }
    expect(VITAL_FLAG_LABELS.FEVER).toBe("Febre");
  });
});

describe("flags added by the 2026-12-16 audit (checklist V6, V7)", () => {
  // ADA Standards of Care in Diabetes, section 6: level 1 hypoglycemia is glucose < 70 mg/dL.
  // 2018 ACC/AHA/HRS bradycardia guideline (Kusumoto et al., Circulation 2019;140:e382): sinus
  // bradycardia is a rate < 50 bpm. Neither was flagged; a chip only draws the doctor's eye.
  it.each([
    [{ CAPILLARY_GLUCOSE: 69 }, ["HYPOGLYCEMIA"]],
    [{ CAPILLARY_GLUCOSE: 70 }, []],
    [{ HEART_RATE: 49 }, ["BRADYCARDIA"]],
    [{ HEART_RATE: 50 }, []],
  ] as const)("%o gives %o", (values, flags) => {
    expect(vitalFlagsOf(values)).toEqual(flags);
  });

  it("labels the new flags in pt-BR", () => {
    expect(VITAL_FLAG_LABELS.HYPOGLYCEMIA).toBe("Hipoglicemia");
    expect(VITAL_FLAG_LABELS.BRADYCARDIA).toBe("Bradicardia");
  });
});
