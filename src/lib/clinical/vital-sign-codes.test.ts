import { describe, expect, it } from "vitest";
import {
  bodyMassIndex,
  isUnderTwoYearsOld,
  measurementsFromVitals,
  VITAL_SIGN_CODES,
  VITAL_SIGN_DEFINITIONS,
} from "./vital-sign-codes";

describe("VitalSignCode map (spec 03, D2)", () => {
  it("pins every code to its LOINC code, UCUM unit, range and pt-BR label", () => {
    expect(VITAL_SIGN_DEFINITIONS).toEqual({
      BP_SYSTOLIC: {
        loinc: "8480-6",
        ucum: "mm[Hg]",
        min: 30,
        max: 350,
        integer: true,
        labelPt: "PA Sistólica (mmHg)",
        field: "bpSystolic",
      },
      BP_DIASTOLIC: {
        loinc: "8462-4",
        ucum: "mm[Hg]",
        min: 20,
        max: 250,
        integer: true,
        labelPt: "PA Diastólica (mmHg)",
        field: "bpDiastolic",
      },
      HEART_RATE: {
        loinc: "8867-4",
        ucum: "/min",
        min: 20,
        max: 300,
        integer: true,
        labelPt: "FC (bpm)",
        field: "heartRate",
      },
      RESPIRATORY_RATE: {
        loinc: "9279-1",
        ucum: "/min",
        min: 4,
        max: 80,
        integer: true,
        labelPt: "FR (irpm)",
        field: "respiratoryRate",
      },
      TEMPERATURE: {
        loinc: "8310-5",
        ucum: "Cel",
        min: 30,
        max: 45,
        integer: false,
        labelPt: "Temp. (°C)",
        field: "temperatureC",
      },
      SPO2: {
        loinc: "59408-5",
        ucum: "%",
        min: 50,
        max: 100,
        integer: true,
        labelPt: "SpO2 (%)",
        field: "spo2",
      },
      WEIGHT: {
        loinc: "29463-7",
        ucum: "kg",
        min: 0.2,
        max: 500,
        integer: false,
        labelPt: "Peso (kg)",
        field: "weightKg",
      },
      HEIGHT: {
        loinc: "8302-2",
        ucum: "cm",
        min: 20,
        max: 300,
        integer: false,
        labelPt: "Altura (cm)",
        field: "heightCm",
      },
      CAPILLARY_GLUCOSE: {
        loinc: "32016-8",
        ucum: "mg/dL",
        min: 10,
        max: 1000,
        integer: true,
        labelPt: "Glicemia capilar (mg/dL)",
        field: "capillaryGlucoseMgDl",
      },
      HEAD_CIRCUMFERENCE: {
        loinc: "9843-4",
        ucum: "cm",
        min: 20,
        max: 70,
        integer: false,
        labelPt: "Perímetro cefálico (cm)",
        field: "headCircumferenceCm",
      },
    });
    expect(VITAL_SIGN_CODES).toHaveLength(10);
  });

  it("turns the filled vital signs of a record into one measurement per value", () => {
    expect(measurementsFromVitals({ bpSystolic: 130, bpDiastolic: 85, heartRate: null })).toEqual([
      { code: "BP_SYSTOLIC", value: 130, unit: "mm[Hg]" },
      { code: "BP_DIASTOLIC", value: 85, unit: "mm[Hg]" },
    ]);
    expect(measurementsFromVitals(null)).toEqual([]);
    expect(measurementsFromVitals({})).toEqual([]);
  });

  it("leaves out values outside the code's range or that are not numbers", () => {
    expect(
      measurementsFromVitals({ weightKg: 0.1, heightCm: "170", spo2: 99, triageId: "x" }),
    ).toEqual([{ code: "SPO2", value: 99, unit: "%" }]);
  });

  it("computes the BMI from weight and height, rounded to one decimal", () => {
    expect(bodyMassIndex(81.5, 176)).toBe(26.3);
    expect(bodyMassIndex(null, 176)).toBeNull();
    expect(bodyMassIndex(70, null)).toBeNull();
  });
});

describe("isUnderTwoYearsOld", () => {
  it("is true until the day before the second birthday, on the clinic's date", () => {
    expect(isUnderTwoYearsOld("2024-12-11", "2026-12-10")).toBe(true);
    expect(isUnderTwoYearsOld("2024-12-10", "2026-12-10")).toBe(false);
    expect(isUnderTwoYearsOld("1990-01-01", "2026-12-10")).toBe(false);
    expect(isUnderTwoYearsOld("not-a-date", "2026-12-10")).toBe(false);
  });
});
