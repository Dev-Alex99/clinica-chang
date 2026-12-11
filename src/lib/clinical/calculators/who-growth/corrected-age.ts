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
  /** Gestational age at birth in whole days (weeks × 7 + days), 22+0 to 44+6 weeks. */
  gestationalAgeAtBirthDays: number;
  /** Whole days from birth to the measurement. */
  chronologicalAgeDays: number;
}

export type CorrectedAgeResult =
  | { kind: "CORRECTED"; correctedAgeDays: number; prematurityDays: number }
  | {
      kind: "NOT_APPLICABLE";
      reason: "INVALID_INPUT" | "TERM_BIRTH" | "OVER_TWO_YEARS" | "BEFORE_TERM_EQUIVALENT_AGE";
    };

const TERM_DAYS = 40 * 7;
const PRETERM_LIMIT_DAYS = 37 * 7;
const MIN_GESTATIONAL_AGE_DAYS = 22 * 7;
const MAX_GESTATIONAL_AGE_DAYS = 44 * 7 + 6;
/** Last chronological day the correction applies to (day 731 is the second birthday in WHO tables). */
const LAST_CORRECTED_DAY = 730;

function isWholeDays(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function correctedAge({ gestationalAgeAtBirthDays, chronologicalAgeDays }: CorrectedAgeInput): CorrectedAgeResult {
  if (
    !isWholeDays(gestationalAgeAtBirthDays) ||
    !isWholeDays(chronologicalAgeDays) ||
    gestationalAgeAtBirthDays < MIN_GESTATIONAL_AGE_DAYS ||
    gestationalAgeAtBirthDays > MAX_GESTATIONAL_AGE_DAYS
  ) {
    return { kind: "NOT_APPLICABLE", reason: "INVALID_INPUT" };
  }
  if (gestationalAgeAtBirthDays >= PRETERM_LIMIT_DAYS) return { kind: "NOT_APPLICABLE", reason: "TERM_BIRTH" };
  if (chronologicalAgeDays > LAST_CORRECTED_DAY) return { kind: "NOT_APPLICABLE", reason: "OVER_TWO_YEARS" };

  const prematurityDays = TERM_DAYS - gestationalAgeAtBirthDays;
  const correctedAgeDays = chronologicalAgeDays - prematurityDays;
  if (correctedAgeDays < 0) return { kind: "NOT_APPLICABLE", reason: "BEFORE_TERM_EQUIVALENT_AGE" };
  return { kind: "CORRECTED", correctedAgeDays, prematurityDays };
}
