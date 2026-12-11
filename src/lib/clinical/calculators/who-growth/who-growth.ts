import type { BiologicalSex } from "@/db/schema/enums";
import type { CalculatorResult } from "../calculator-result";
import { lmsMeasurementAtZ, lmsValueAtZ, lmsZScore, standardNormalCdf } from "./lms";
import {
  lastTableAgeDays,
  lmsAtAge,
  type GrowthIndicator,
  type GrowthReference,
  type GrowthSex,
} from "./who-growth-tables";

/**
 * WHO growth calculators: z-score and percentile of weight, length/height, BMI and head
 * circumference for age (WHO Child Growth Standards 0–5 years, WHO Growth Reference 5–19 years),
 * and the P3–P97 curves a growth chart draws.
 *
 * Pending clinical validation (Dra. Adalfa). Conventions, all WHO's:
 * - Age is whole days (from birth date to measurement date). Below 731 days the length/height
 *   value is read as recumbent length, from 731 days as standing height; no ±0.7 cm adjustment
 *   for the other position is applied here.
 * - Weight-for-age and BMI-for-age use the restricted LMS method beyond ±3 SD.
 * - Nothing is extrapolated: an age without a table row, or a value more than 4 SD from the median
 *   (the edge of the WHO published z-score tables), is `OUT_OF_RANGE` with the covered interval.
 */

export type { GrowthIndicator, GrowthReference, GrowthSex } from "./who-growth-tables";
export { WHO_GROWTH_TABLE_SOURCES } from "./who-growth-tables";

export interface GrowthInput {
  indicator: GrowthIndicator;
  sex: BiologicalSex;
  /** Whole days of age at the measurement, ≥ 0. Use the corrected age when it applies. */
  ageDays: number;
  /** kg, cm or kg/m² according to the indicator. */
  value: number;
}

export interface GrowthAssessment {
  zScore: number;
  percentile: number;
  reference: GrowthReference;
}

/** Fields of `GrowthInput` a refusal names; `sex` is refused when WHO publishes no table for it. */
export type GrowthInputField = "ageDays" | "value" | "sex";

/** Largest |z| the WHO published z-score tables cover. */
const MAX_TABLE_Z = 4;

const RESTRICTED_LMS: Readonly<Record<GrowthIndicator, boolean>> = {
  WEIGHT_FOR_AGE: true,
  BMI_FOR_AGE: true,
  LENGTH_HEIGHT_FOR_AGE: false,
  HEAD_CIRCUMFERENCE_FOR_AGE: false,
};

/** UCUM unit of each indicator's measurement. */
const MEASUREMENT_UNIT: Readonly<Record<GrowthIndicator, string>> = {
  WEIGHT_FOR_AGE: "kg",
  LENGTH_HEIGHT_FOR_AGE: "cm",
  BMI_FOR_AGE: "kg/m2",
  HEAD_CIRCUMFERENCE_FOR_AGE: "cm",
};

function isGrowthSex(sex: BiologicalSex): sex is GrowthSex {
  return sex === "MALE" || sex === "FEMALE";
}

function isWholeAge(ageDays: number): boolean {
  return Number.isSafeInteger(ageDays) && ageDays >= 0;
}

export function assessGrowth(
  input: GrowthInput,
): CalculatorResult<GrowthAssessment, GrowthInputField> {
  const { indicator, sex, ageDays, value } = input;
  if (!isWholeAge(ageDays)) return { status: "INVALID_INPUT", input: "ageDays" };
  if (!Number.isFinite(value) || value <= 0) return { status: "INVALID_INPUT", input: "value" };
  if (!isGrowthSex(sex)) return { status: "INVALID_INPUT", input: "sex" };

  const lookup = lmsAtAge(indicator, sex, ageDays);
  if (lookup.kind === "AGE_ABOVE_TABLE") {
    return {
      status: "OUT_OF_RANGE",
      input: "ageDays",
      min: 0,
      max: lastTableAgeDays(indicator, sex),
      unit: "d",
    };
  }

  const { lms, reference } = lookup.value;
  const restricted = RESTRICTED_LMS[indicator];
  const zScore = lmsZScore(lms, value, restricted);
  if (Math.abs(zScore) > MAX_TABLE_Z) {
    return {
      status: "OUT_OF_RANGE",
      input: "value",
      min: lmsMeasurementAtZ(lms, -MAX_TABLE_Z, restricted),
      max: lmsMeasurementAtZ(lms, MAX_TABLE_Z, restricted),
      unit: MEASUREMENT_UNIT[indicator],
    };
  }
  return {
    status: "OK",
    value: { zScore, percentile: standardNormalCdf(zScore) * 100, reference },
  };
}

/** z-scores of the percentiles the growth chart draws: Φ⁻¹(0.03) and Φ⁻¹(0.15), and their mirrors. */
const Z_P3 = -1.880793608151251;
const Z_P15 = -1.0364333894937898;

export interface PercentileCurvePoint {
  ageDays: number;
  reference: GrowthReference;
  p3: number;
  p15: number;
  p50: number;
  p85: number;
  p97: number;
}

export interface PercentileCurvesInput {
  indicator: GrowthIndicator;
  sex: GrowthSex;
  fromAgeDays: number;
  toAgeDays: number;
  stepDays: number;
}

/**
 * P3, P15, P50, P85 and P97 every `stepDays` from `fromAgeDays`, always ending on `toAgeDays`.
 * Ages without a table row are left out, never extrapolated.
 */
export function growthPercentileCurves(input: PercentileCurvesInput): PercentileCurvePoint[] {
  const { indicator, sex, fromAgeDays, toAgeDays, stepDays } = input;
  if (!isWholeAge(fromAgeDays) || !isWholeAge(toAgeDays) || fromAgeDays > toAgeDays) {
    throw new RangeError(
      "growthPercentileCurves: fromAgeDays and toAgeDays must be whole days, from ≤ to",
    );
  }
  if (!Number.isSafeInteger(stepDays) || stepDays < 1) {
    throw new RangeError("growthPercentileCurves: stepDays must be a whole number ≥ 1");
  }

  const points: PercentileCurvePoint[] = [];
  for (let ageDays = fromAgeDays; ; ageDays = Math.min(ageDays + stepDays, toAgeDays)) {
    const lookup = lmsAtAge(indicator, sex, ageDays);
    if (lookup.kind === "FOUND") {
      const { lms, reference } = lookup.value;
      points.push({
        ageDays,
        reference,
        p3: lmsValueAtZ(lms, Z_P3),
        p15: lmsValueAtZ(lms, Z_P15),
        p50: lms.m,
        p85: lmsValueAtZ(lms, -Z_P15),
        p97: lmsValueAtZ(lms, -Z_P3),
      });
    }
    if (ageDays === toAgeDays) return points;
  }
}
