import { criticalInterpretation } from "./lab-critical-values";
import type { LabCriticalLimits } from "./lab-critical-values";
import type {
  ObservationCodeAnswer,
  ObservationInterpretation,
  ObservationValueType,
} from "./observation-codes";

/**
 * How a lab value reads against its range (spec 04, D2/D4). Pure and without server dependencies:
 * the service stores the interpretation it computes, and the result table marks ↑/↓ with the same
 * rule while the doctor types.
 */

/** Interpretations that make an exam order "Valores alterados" (spec 04, D4). */
export const ABNORMAL_INTERPRETATIONS = [
  "LOW",
  "HIGH",
  "CRITICAL_LOW",
  "CRITICAL_HIGH",
  "ABNORMAL",
] as const satisfies readonly ObservationInterpretation[];

export function isAbnormalInterpretation(
  interpretation: ObservationInterpretation | null,
): boolean {
  return (
    interpretation !== null &&
    (ABNORMAL_INTERPRETATIONS as readonly ObservationInterpretation[]).includes(interpretation)
  );
}

export interface InterpretationInput {
  readonly valueType: ObservationValueType;
  readonly value: number | null;
  readonly valueCode: string | null;
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly answers: readonly Pick<ObservationCodeAnswer, "code" | "normal">[] | null;
  /** The code's precision: its bounds are the last normal values at this many decimals. */
  readonly decimals: number | null;
  /** The analyte's panic limits (ticket 21, L3); omitted or `null`: none. */
  readonly critical?: LabCriticalLimits | null;
}

/** Absorbs the binary error of `value * 10^d` (4,21 × 100 = 420,99999999999994). */
const PRECISION_EPSILON = 1e-6;

/**
 * A quantity is `LOW` from one step of the code's precision below the low bound, `HIGH` from one
 * step above the high bound, otherwise `NORMAL` (review N19). A bound is the last normal value at the
 * code's precision ("< 5,7 %" is stored as 5,6 with one decimal), so 5,65 typed with two decimals is
 * still normal and 5,7 is high. Without a precision both bounds are inclusive. Without a bound there
 * is nothing to read it against: `null`. A coded answer is `NORMAL` when the catalog marks it
 * normal, else `ABNORMAL`; `null` when no answer is marked. A quantity beyond a panic limit is
 * `CRITICAL_LOW` / `CRITICAL_HIGH` before any range, even with none (ticket 21, L3).
 */
export function interpretObservation(input: InterpretationInput): ObservationInterpretation | null {
  if (input.valueType === "QUANTITY") {
    const critical =
      input.value === null ? null : criticalInterpretation(input.value, input.critical ?? null);
    if (critical !== null) {
      return critical;
    }
    if (input.value === null || (input.referenceLow === null && input.referenceHigh === null)) {
      return null;
    }
    const scale = input.decimals === null ? null : 10 ** input.decimals;
    const value = input.value;
    const below = (low: number) =>
      scale === null ? value < low : value * scale <= low * scale - 1 + PRECISION_EPSILON;
    const above = (high: number) =>
      scale === null ? value > high : value * scale >= high * scale + 1 - PRECISION_EPSILON;
    if (input.referenceLow !== null && below(input.referenceLow)) {
      return "LOW";
    }
    if (input.referenceHigh !== null && above(input.referenceHigh)) {
      return "HIGH";
    }
    return "NORMAL";
  }
  if (input.valueType === "CODED" && input.valueCode !== null && input.answers !== null) {
    if (!input.answers.some((answer) => answer.normal !== undefined)) {
      return null;
    }
    const answer = input.answers.find((candidate) => candidate.code === input.valueCode);
    return answer?.normal === true ? "NORMAL" : "ABNORMAL";
  }
  return null;
}

/** ↑ for a high value, ↓ for a low one, nothing otherwise. */
export function interpretationArrow(
  interpretation: ObservationInterpretation | null,
): "↑" | "↓" | null {
  if (interpretation === "HIGH" || interpretation === "CRITICAL_HIGH") {
    return "↑";
  }
  if (interpretation === "LOW" || interpretation === "CRITICAL_LOW") {
    return "↓";
  }
  return null;
}

export interface ReferenceRange {
  readonly low: number | null;
  readonly high: number | null;
  readonly text: string | null;
}

/** A row of `observation_code_reference_ranges`. */
export interface ReferenceRangeRow extends ReferenceRange {
  readonly biologicalSex: string | null;
  readonly ageFromDays: number | null;
  readonly ageToDays: number | null;
}

/**
 * The default range for a patient. With range rows, the one for the patient's sex wins over the one
 * for both sexes, within the age band; none matching (a child, a sex the rows do not name) gives no
 * default, so the doctor types the lab's range. Without rows, the catalog default.
 */
export function selectDefaultRange(
  rows: readonly ReferenceRangeRow[],
  patient: { readonly biologicalSex: string; readonly ageInDays: number | null },
  catalogDefault: ReferenceRange | null,
): ReferenceRange | null {
  if (rows.length === 0) {
    return catalogDefault;
  }
  const { ageInDays } = patient;
  const inAgeBand = rows.filter(
    (row) =>
      (row.ageFromDays === null || (ageInDays !== null && ageInDays >= row.ageFromDays)) &&
      (row.ageToDays === null || (ageInDays !== null && ageInDays < row.ageToDays)),
  );
  const chosen =
    inAgeBand.find((row) => row.biologicalSex === patient.biologicalSex) ??
    inAgeBand.find((row) => row.biologicalSex === null);
  return chosen === undefined ? null : { low: chosen.low, high: chosen.high, text: chosen.text };
}
