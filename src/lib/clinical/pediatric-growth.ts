import type { BiologicalSex } from "@/db/schema/enums";
import type * as WhoGrowth from "./calculators/who-growth";
import type { CorrectedAge, GrowthIndicator } from "./calculators/who-growth";

/**
 * The growth assessment Pediatria shows (spec 04, D6; OD7): z-score and percentile of each
 * measurement on the WHO curves, at the corrected age of a preterm child up to two years, with
 * the length/height adjusted for the position it was measured in. Shown, never stored.
 *
 * Pure; the WHO tables (~0.5 MB) arrive as the `who` argument, so a client loads them with a
 * dynamic `import()` only when a growth view opens. Pending clinical validation (Dra. Adalfa).
 */

export type WhoGrowthModule = Pick<
  typeof WhoGrowth,
  "assessGrowth" | "correctedAge" | "growthPercentileCurves"
>;

export type LengthPosition = "RECUMBENT" | "STANDING";

/** Last day of age the WHO standards read length (recumbent) and the head circumference is asked. */
export const LAST_RECUMBENT_DAY = 730;

/**
 * WHO convention: length (recumbent) is about 0.7 cm more than height (standing). A child under
 * two measured standing gets +0.7 cm; from two, measured lying down, −0.7 cm.
 */
const POSITION_ADJUSTMENT_CM = 0.7;

export interface BirthGestationalAge {
  readonly weeks: number | null;
  readonly days: number | null;
}

const TERM_DAYS = 40 * 7;

/**
 * Why a preterm child's measurement is not read on the WHO curves (review I9):
 * - `BEFORE_TERM_EQUIVALENT`: the corrected age is still negative. The WHO standards start at
 *   term; a preterm growth chart applies (Fenton & Kim, BMC Pediatr 2013;13:59; INTERGROWTH-21st,
 *   Villar et al., Lancet Glob Health 2015;3:e681).
 * - `GESTATIONAL_AGE_BELOW_22_WEEKS`: under two years, the correction is validated from 22+0 weeks
 *   only (`correctedAge`), so neither the corrected nor the chronological age is safe to read.
 * Pending clinical validation (Dra. Adalfa).
 */
export type PretermCurvesReason = "BEFORE_TERM_EQUIVALENT" | "GESTATIONAL_AGE_BELOW_22_WEEKS";

/** What the doctor reads instead of a WHO z-score while `PRETERM_CURVES` applies. */
export const PRETERM_CURVES_ADVICE_PT_BR = "usar curvas de prematuro (Fenton/INTERGROWTH-21st)";

/**
 * The age a measurement is read at: on the WHO curves, the corrected age when it applies, else
 * the chronological one; or no WHO reading at all, for a preterm child a preterm chart covers.
 */
export type GrowthAge =
  | {
      readonly status: "WHO";
      readonly chronologicalAgeDays: number;
      readonly ageDays: number;
      readonly corrected: CorrectedAge | null;
    }
  | {
      readonly status: "PRETERM_CURVES";
      readonly reason: PretermCurvesReason;
      readonly chronologicalAgeDays: number;
      readonly prematurityDays: number;
    };

export function growthAge(
  who: Pick<WhoGrowthModule, "correctedAge">,
  chronologicalAgeDays: number,
  birth: BirthGestationalAge,
): GrowthAge {
  const chronological: GrowthAge = {
    status: "WHO",
    chronologicalAgeDays,
    ageDays: chronologicalAgeDays,
    corrected: null,
  };
  if (birth.weeks === null) {
    return chronological;
  }
  const gestationalAgeAtBirthDays = birth.weeks * 7 + (birth.days ?? 0);
  const result = who.correctedAge({ gestationalAgeAtBirthDays, chronologicalAgeDays });
  if (result.status === "OK") {
    return {
      status: "WHO",
      chronologicalAgeDays,
      ageDays: result.value.correctedAgeDays,
      corrected: result.value,
    };
  }
  if (result.status !== "OUT_OF_RANGE" || chronologicalAgeDays > LAST_RECUMBENT_DAY) {
    return chronological;
  }
  const prematurityDays = TERM_DAYS - gestationalAgeAtBirthDays;
  if (result.input === "gestationalAgeAtBirthDays" && gestationalAgeAtBirthDays < result.min) {
    return {
      status: "PRETERM_CURVES",
      reason: "GESTATIONAL_AGE_BELOW_22_WEEKS",
      chronologicalAgeDays,
      prematurityDays,
    };
  }
  if (result.input === "chronologicalAgeDays" && chronologicalAgeDays < result.min) {
    return {
      status: "PRETERM_CURVES",
      reason: "BEFORE_TERM_EQUIVALENT",
      chronologicalAgeDays,
      prematurityDays,
    };
  }
  return chronological;
}

/** The length/height to read on the curves: the measured one, adjusted when the position is not WHO's for the age. */
export function adjustedLengthHeightCm(
  valueCm: number,
  ageDays: number,
  position: LengthPosition | null,
): number {
  if (position === "STANDING" && ageDays <= LAST_RECUMBENT_DAY)
    return valueCm + POSITION_ADJUSTMENT_CM;
  if (position === "RECUMBENT" && ageDays > LAST_RECUMBENT_DAY)
    return valueCm - POSITION_ADJUSTMENT_CM;
  return valueCm;
}

export interface GrowthMeasurements {
  readonly weightKg: number | null;
  readonly lengthHeightCm: number | null;
  readonly headCircumferenceCm: number | null;
}

/** Which side of the WHO table a value beyond it lies on; `null` when the age is past the table. */
export type OutOfTableSide = "BELOW" | "ABOVE" | null;

export type GrowthRowResult =
  | { readonly status: "OK"; readonly zScore: number; readonly percentile: number }
  | { readonly status: "OUT_OF_RANGE"; readonly side: OutOfTableSide };

/**
 * The reading of a WHO calculator result: a value beyond the table edge keeps the side it lies on
 * (audit 2026-12-16, PD2), so a severe deficit never reads as a bare "Fora da tabela".
 */
export function growthRowResult(
  result: ReturnType<WhoGrowthModule["assessGrowth"]>,
  value: number,
): GrowthRowResult {
  if (result.status === "OK") {
    return { status: "OK", zScore: result.value.zScore, percentile: result.value.percentile };
  }
  if (result.status === "OUT_OF_RANGE" && result.input === "value") {
    return { status: "OUT_OF_RANGE", side: value < result.min ? "BELOW" : "ABOVE" };
  }
  return { status: "OUT_OF_RANGE", side: null };
}

export interface GrowthRow {
  readonly indicator: GrowthIndicator;
  /** The value read on the curve (the BMI computed, the length/height adjusted). */
  readonly value: number;
  readonly adjusted: boolean;
  readonly result: GrowthRowResult;
}

export interface PediatricGrowthAssessment {
  readonly age: GrowthAge;
  readonly rows: readonly GrowthRow[];
}

export interface PediatricGrowthInput {
  readonly sex: BiologicalSex;
  readonly chronologicalAgeDays: number;
  readonly birth: BirthGestationalAge;
  readonly position: LengthPosition | null;
  readonly measurements: GrowthMeasurements;
}

export function assessPediatricGrowth(
  who: WhoGrowthModule,
  input: PediatricGrowthInput,
): PediatricGrowthAssessment {
  const age = growthAge(who, input.chronologicalAgeDays, input.birth);
  if (age.status === "PRETERM_CURVES") {
    return { age, rows: [] };
  }
  const { weightKg, lengthHeightCm, headCircumferenceCm } = input.measurements;
  const rows: GrowthRow[] = [];
  const add = (indicator: GrowthIndicator, value: number, adjusted: boolean): void => {
    const result = who.assessGrowth({ indicator, sex: input.sex, ageDays: age.ageDays, value });
    rows.push({ indicator, value, adjusted, result: growthRowResult(result, value) });
  };
  const lengthHeight =
    lengthHeightCm === null
      ? null
      : adjustedLengthHeightCm(lengthHeightCm, age.ageDays, input.position);
  if (weightKg !== null) add("WEIGHT_FOR_AGE", weightKg, false);
  if (lengthHeight !== null && lengthHeightCm !== null) {
    add("LENGTH_HEIGHT_FOR_AGE", lengthHeight, lengthHeight !== lengthHeightCm);
  }
  if (weightKg !== null && lengthHeight !== null && lengthHeight > 0) {
    add("BMI_FOR_AGE", weightKg / (lengthHeight / 100) ** 2, false);
  }
  if (headCircumferenceCm !== null && input.chronologicalAgeDays <= LAST_RECUMBENT_DAY) {
    add("HEAD_CIRCUMFERENCE_FOR_AGE", headCircumferenceCm, false);
  }
  return { age, rows };
}

const DAYS_PER_MONTH = 30.4375;

/** "3 meses e 12 dias", "1 ano e 4 meses", "6 anos": an age in days as a pediatrician reads it. */
export function formatAgeDaysPtBr(ageDays: number): string {
  const plural = (count: number, one: string, many: string): string =>
    `${count} ${count === 1 ? one : many}`;
  const totalMonths = Math.floor(ageDays / DAYS_PER_MONTH);
  if (totalMonths < 1) return plural(ageDays, "dia", "dias");
  if (totalMonths < 12) {
    const days = Math.floor(ageDays - totalMonths * DAYS_PER_MONTH);
    return days === 0
      ? plural(totalMonths, "mês", "meses")
      : `${plural(totalMonths, "mês", "meses")} e ${plural(days, "dia", "dias")}`;
  }
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  return months === 0 || years >= 5
    ? plural(years, "ano", "anos")
    : `${plural(years, "ano", "anos")} e ${plural(months, "mês", "meses")}`;
}

/** "−1,23" with a true minus sign, two decimals. */
export function formatZScorePtBr(zScore: number): string {
  const text = Math.abs(zScore).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return zScore < 0 && text !== "0,00" ? `−${text}` : text;
}

/** "P50", "P2,3", "< P0,1", "> P99,9". */
export function formatPercentilePtBr(percentile: number): string {
  if (percentile < 0.1) return "< P0,1";
  if (percentile > 99.9) return "> P99,9";
  const digits = percentile < 3 || percentile > 97 ? 1 : 0;
  return `P${percentile.toLocaleString("pt-BR", { maximumFractionDigits: digits })}`;
}

/** The z-score cell: "−1,23", "< −4 (abaixo da tabela)", "> +4 (acima da tabela)" or "Fora da tabela". */
export function growthZScoreTextPtBr(result: GrowthRowResult): string {
  if (result.status === "OK") return formatZScorePtBr(result.zScore);
  if (result.side === "BELOW") return "< −4 (abaixo da tabela)";
  if (result.side === "ABOVE") return "> +4 (acima da tabela)";
  return "Fora da tabela";
}

/** The percentile cell: "P50", "< P0,1" below the table, "> P99,9" above it, "—" past its ages. */
export function growthPercentileTextPtBr(result: GrowthRowResult): string {
  if (result.status === "OK") return formatPercentilePtBr(result.percentile);
  if (result.side === "BELOW") return "< P0,1";
  if (result.side === "ABOVE") return "> P99,9";
  return "—";
}

export const GROWTH_INDICATOR_LABELS: Readonly<Record<GrowthIndicator, string>> = {
  WEIGHT_FOR_AGE: "Peso para a idade",
  LENGTH_HEIGHT_FOR_AGE: "Comprimento/estatura para a idade",
  BMI_FOR_AGE: "IMC para a idade",
  HEAD_CIRCUMFERENCE_FOR_AGE: "Perímetro cefálico para a idade",
};
