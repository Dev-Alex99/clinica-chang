import type { BiologicalSex } from "@/db/schema/enums";
import type { GrowthIndicator, PercentileCurvePoint } from "@/lib/clinical/calculators/who-growth";
import { ageInDays } from "@/lib/clinical/forms/form-definition";
import { BIRTH_HISTORY_CODES } from "@/lib/clinical/pediatric-observation-codes";
import { growthAge, growthRowResult, LAST_RECUMBENT_DAY } from "@/lib/clinical/pediatric-growth";
import type {
  BirthGestationalAge,
  GrowthRowResult,
  WhoGrowthModule,
} from "@/lib/clinical/pediatric-growth";
import { chartPoints } from "./evolution-model";
import type { EvolutionEntry, ObservationSeriesDto } from "./evolution-model";

/**
 * The growth-curve mode of "Evolução" (spec 04, D6; OD7): a weight, length/height, BMI or head
 * circumference series drawn against age on the WHO percentile bands of the patient's sex, at the
 * corrected age of a preterm child up to two years. Pending clinical validation (Dra. Adalfa).
 */

/** The series that have a WHO curve, keyed by their "Evolução" entry. */
const GROWTH_INDICATOR_OF_ENTRY: Readonly<Record<string, GrowthIndicator>> = {
  WEIGHT: "WEIGHT_FOR_AGE",
  HEIGHT: "LENGTH_HEIGHT_FOR_AGE",
  BMI: "BMI_FOR_AGE",
  HEAD_CIRCUMFERENCE: "HEAD_CIRCUMFERENCE_FOR_AGE",
};

/** Last day of the WHO 2007 reference (19 years); older measurements have no curve. */
const LAST_GROWTH_DAY = 6939;
/** About how many points a percentile curve is drawn with. */
const CURVE_SAMPLES = 60;

/** Who the curves are read for: the WHO publishes them for male and female. */
export interface GrowthPatient {
  readonly birthDate: string;
  readonly sex: BiologicalSex;
}

export function growthIndicatorOf(entry: EvolutionEntry): GrowthIndicator | null {
  return GROWTH_INDICATOR_OF_ENTRY[entry.key] ?? null;
}

function lastPointValue(series: readonly ObservationSeriesDto[], code: string): number | null {
  const points = series.find((entry) => entry.code === code)?.points ?? [];
  let latest: { readonly time: number; readonly value: number } | null = null;
  for (const point of points) {
    const time = Date.parse(point.measuredAt);
    if (point.value !== null && (latest === null || time > latest.time))
      latest = { time, value: point.value };
  }
  return latest?.value ?? null;
}

/** The gestational age at birth the patient's history records, if any. */
export function birthGestationalAgeOf(
  series: readonly ObservationSeriesDto[],
): BirthGestationalAge {
  return {
    weeks: lastPointValue(series, BIRTH_HISTORY_CODES.gestationalAgeWeeks),
    days: lastPointValue(series, BIRTH_HISTORY_CODES.gestationalAgeDays),
  };
}

/** Whether an entry can be drawn as a growth curve for this patient. */
export function hasGrowthCurve(
  entry: EvolutionEntry,
  patient: GrowthPatient | undefined,
): patient is GrowthPatient {
  if (patient === undefined || (patient.sex !== "MALE" && patient.sex !== "FEMALE")) return false;
  const indicator = growthIndicatorOf(entry);
  const line = entry.lines[0];
  if (indicator === null || line === undefined) return false;
  const lastDay = indicator === "HEAD_CIRCUMFERENCE_FOR_AGE" ? LAST_RECUMBENT_DAY : LAST_GROWTH_DAY;
  return chartPoints(line, null).some((point) => {
    const age = ageInDays(patient.birthDate, new Date(point.time));
    return age >= 0 && age <= lastDay;
  });
}

export interface GrowthCurvePoint {
  readonly time: number;
  readonly value: number;
  /** The age the point is read at (corrected when `corrected`). */
  readonly ageDays: number;
  readonly corrected: boolean;
  readonly zScore: number | null;
  readonly percentile: number | null;
  /** The reading on the WHO table, with the side of a value beyond it (audit 2026-12-16, PD2). */
  readonly result: GrowthRowResult;
}

export interface GrowthCurve {
  readonly indicator: GrowthIndicator;
  readonly points: readonly GrowthCurvePoint[];
  readonly bands: readonly PercentileCurvePoint[];
  /** Measurements of a preterm child before term-equivalent age, left off the WHO curve (review I9). */
  readonly pretermPointCount: number;
}

export function growthCurve(
  who: WhoGrowthModule,
  entry: EvolutionEntry,
  patient: GrowthPatient,
  birth: BirthGestationalAge,
): GrowthCurve | null {
  const indicator = growthIndicatorOf(entry);
  const line = entry.lines[0];
  if (
    indicator === null ||
    line === undefined ||
    (patient.sex !== "MALE" && patient.sex !== "FEMALE")
  )
    return null;
  const lastDay = indicator === "HEAD_CIRCUMFERENCE_FOR_AGE" ? LAST_RECUMBENT_DAY : LAST_GROWTH_DAY;
  const points: GrowthCurvePoint[] = [];
  let pretermPointCount = 0;
  for (const point of chartPoints(line, null)) {
    const chronological = ageInDays(patient.birthDate, new Date(point.time));
    if (chronological < 0 || chronological > lastDay) continue;
    const age = growthAge(who, chronological, birth);
    if (age.status === "PRETERM_CURVES") {
      pretermPointCount += 1;
      continue;
    }
    const result = who.assessGrowth({
      indicator,
      sex: patient.sex,
      ageDays: age.ageDays,
      value: point.value,
    });
    points.push({
      time: point.time,
      value: point.value,
      ageDays: age.ageDays,
      corrected: age.corrected !== null,
      zScore: result.status === "OK" ? result.value.zScore : null,
      percentile: result.status === "OK" ? result.value.percentile : null,
      result: growthRowResult(result, point.value),
    });
  }
  if (points.length === 0) {
    return pretermPointCount === 0 ? null : { indicator, points, bands: [], pretermPointCount };
  }
  const ages = points.map((point) => point.ageDays);
  const first = Math.min(...ages);
  const last = Math.max(...ages);
  const pad = Math.max(30, Math.round((last - first) * 0.1));
  const fromAgeDays = Math.max(0, first - pad);
  const toAgeDays = Math.min(lastDay, last + pad);
  const bands = who.growthPercentileCurves({
    indicator,
    sex: patient.sex,
    fromAgeDays,
    toAgeDays,
    stepDays: Math.max(1, Math.round((toAgeDays - fromAgeDays) / CURVE_SAMPLES)),
  });
  return { indicator, points, bands, pretermPointCount };
}
