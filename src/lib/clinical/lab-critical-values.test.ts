import { describe, expect, it } from "vitest";
import { labCriticalLimits } from "./lab-critical-values";
import { interpretObservation } from "./lab-result-interpretation";
import { LAB_OBSERVATION_CODES } from "./lab-observation-codes";

function interpret(
  code: string,
  value: number,
  range: { low: number | null; high: number | null } | null = null,
) {
  const seed = LAB_OBSERVATION_CODES.find((candidate) => candidate.code === code);
  const unisex =
    seed?.referenceRanges?.find((row) => row.biologicalSex === null) ?? seed?.referenceRanges?.[0];
  return interpretObservation({
    valueType: "QUANTITY",
    value,
    valueCode: null,
    referenceLow: range === null ? (unisex?.low ?? null) : range.low,
    referenceHigh: range === null ? (unisex?.high ?? null) : range.high,
    answers: null,
    decimals: seed?.decimals ?? null,
    critical: labCriticalLimits(code),
  });
}

describe("critical (panic) lab values (ticket 21, L3)", () => {
  it.each([
    ["POTASSIUM", 7.0, "CRITICAL_HIGH"],
    ["POTASSIUM", 2.5, "CRITICAL_LOW"],
    ["POTASSIUM", 5.5, "HIGH"],
    ["POTASSIUM", 3.2, "LOW"],
    ["SODIUM", 118, "CRITICAL_LOW"],
    ["SODIUM", 162, "CRITICAL_HIGH"],
    ["SODIUM", 130, "LOW"],
    ["GLUCOSE_FASTING", 40, "CRITICAL_LOW"],
    ["GLUCOSE_FASTING", 450, "CRITICAL_HIGH"],
    ["GLUCOSE_FASTING", 250, "HIGH"],
    ["HEMOGLOBIN", 6.5, "CRITICAL_LOW"],
    ["HEMOGLOBIN", 21, "CRITICAL_HIGH"],
    ["PLATELETS", 30, "CRITICAL_LOW"],
    ["PLATELETS", 1000, "CRITICAL_HIGH"],
    ["PLATELETS", 120, "LOW"],
    ["LEUKOCYTES", 1.5, "CRITICAL_LOW"],
    ["LEUKOCYTES", 35, "CRITICAL_HIGH"],
    ["NEUTROPHILS", 0.3, "CRITICAL_LOW"],
    ["CREATININE", 8, "CRITICAL_HIGH"],
    ["INR", 5.2, "CRITICAL_HIGH"],
    ["INR", 2.5, "HIGH"],
  ])("reads %s %s as %s", (code, value, expected) => {
    expect(interpret(code, value)).toBe(expected);
  });

  it("reads a critical value as critical even against the range the lab printed, or with no range at all", () => {
    expect(interpret("POTASSIUM", 7.0, { low: 3.5, high: 5.5 })).toBe("CRITICAL_HIGH");
    expect(interpret("POTASSIUM", 7.0, { low: null, high: null })).toBe("CRITICAL_HIGH");
  });

  it("reads a potassium of 6,0 mmol/L as critical (decided 2026-12-16, pending Dra. Adalfa)", () => {
    expect(interpret("POTASSIUM", 6.0)).toBe("CRITICAL_HIGH");
    expect(interpret("POTASSIUM", 5.9)).toBe("HIGH");
  });

  it.each([
    ["POTASSIUM"],
    ["SODIUM"],
    ["GLUCOSE_FASTING"],
    ["HEMOGLOBIN"],
    ["PLATELETS"],
    ["LEUKOCYTES"],
    ["CREATININE"],
    ["NEUTROPHILS"],
    ["INR"],
  ])("flags a %s value exactly on a panic limit as critical (inclusive limits)", (code) => {
    const limits = labCriticalLimits(code);
    expect(limits).not.toBeNull();
    const below = limits?.below ?? null;
    const above = limits?.above ?? null;
    if (below !== null) {
      expect(interpret(code, below)).toBe("CRITICAL_LOW");
    }
    if (above !== null) {
      expect(interpret(code, above)).toBe("CRITICAL_HIGH");
    }
  });

  it("reads sodium 120 and glucose 50 as critically low", () => {
    expect(interpret("SODIUM", 120)).toBe("CRITICAL_LOW");
    expect(interpret("GLUCOSE_FASTING", 50)).toBe("CRITICAL_LOW");
  });

  it("names a cited source for every limit, and has none for an analyte without panic values", () => {
    expect(labCriticalLimits("POTASSIUM")?.source).toMatch(/Kost/);
    expect(labCriticalLimits("TSH")).toBeNull();
  });
});
