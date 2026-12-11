import type { CalculatorResult } from "../calculator-result";

/**
 * Corrected age of a preterm child, for plotting on the WHO growth curves.
 *
 * corrected age = chronological age − (40 weeks − gestational age at birth)
 *
 * Applies only to a birth before 37 weeks and while the chronological age is under two years
 * (≤ 730 days, the last day the WHO standards read as "under 2"). Pending clinical validation
 * (Dra. Adalfa).
 */

export interface CorrectedAgeInput {
  /** Gestational age at birth in whole days (weeks × 7 + days). */
  gestationalAgeAtBirthDays: number;
  /** Whole days from birth to the measurement. */
  chronologicalAgeDays: number;
}

export interface CorrectedAge {
  correctedAgeDays: number;
  prematurityDays: number;
}

const TERM_DAYS = 40 * 7;
/** Validity interval of the gestational age at birth: 22+0 to 36+6 weeks (preterm only). */
const MIN_GESTATIONAL_AGE_DAYS = 22 * 7;
const MAX_GESTATIONAL_AGE_DAYS = 37 * 7 - 1;
/** Last chronological day the correction applies to (day 731 is the second birthday in WHO tables). */
const LAST_CORRECTED_DAY = 730;

function isWholeDays(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * A term birth (≥ 37 weeks) is `OUT_OF_RANGE` on the gestational age: the chronological age is
 * used as is. The chronological age must lie between term-equivalent age (corrected age 0; the
 * WHO curves do not apply before it) and 730 days.
 */
export function correctedAge({
  gestationalAgeAtBirthDays,
  chronologicalAgeDays,
}: CorrectedAgeInput): CalculatorResult<CorrectedAge, keyof CorrectedAgeInput> {
  if (!isWholeDays(gestationalAgeAtBirthDays))
    return { status: "INVALID_INPUT", input: "gestationalAgeAtBirthDays" };
  if (!isWholeDays(chronologicalAgeDays))
    return { status: "INVALID_INPUT", input: "chronologicalAgeDays" };
  if (
    gestationalAgeAtBirthDays < MIN_GESTATIONAL_AGE_DAYS ||
    gestationalAgeAtBirthDays > MAX_GESTATIONAL_AGE_DAYS
  ) {
    return {
      status: "OUT_OF_RANGE",
      input: "gestationalAgeAtBirthDays",
      min: MIN_GESTATIONAL_AGE_DAYS,
      max: MAX_GESTATIONAL_AGE_DAYS,
      unit: "d",
    };
  }

  const prematurityDays = TERM_DAYS - gestationalAgeAtBirthDays;
  if (chronologicalAgeDays < prematurityDays || chronologicalAgeDays > LAST_CORRECTED_DAY) {
    return {
      status: "OUT_OF_RANGE",
      input: "chronologicalAgeDays",
      min: prematurityDays,
      max: LAST_CORRECTED_DAY,
      unit: "d",
    };
  }
  return {
    status: "OK",
    value: { correctedAgeDays: chronologicalAgeDays - prematurityDays, prematurityDays },
  };
}
