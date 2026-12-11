import type { CalculatorId } from "../calculators/calculator-registry";
import { gestationalAgeByLmp } from "../calculators/obstetric-calculators";
import type { FormValue } from "./form-definition";

/**
 * How a `computed` field shows its calculator's result (spec 04, D5). Each evaluator reads the
 * calculator's inputs (already mapped from the form's fields) and the consultation date, and
 * answers the pt-BR text to show, or `null` while an input is missing or out of the formula's range.
 * Results are shown, never stored. A form may cite only calculators that have an evaluator here.
 */
export type ComputedFieldEvaluator = (
  inputs: Readonly<Record<string, FormValue | undefined>>,
  referenceDate: string,
) => string | null;

function isoDatePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}

export const COMPUTED_FIELD_EVALUATORS: Readonly<
  Partial<Record<CalculatorId, ComputedFieldEvaluator>>
> = {
  naegele_lmp: (inputs, referenceDate) => {
    const lmp = inputs["lmp"];
    if (typeof lmp !== "string") {
      return null;
    }
    const result = gestationalAgeByLmp({ lmp, referenceDate });
    if (result.status !== "OK") {
      return null;
    }
    const { weeks, days } = result.value.gestationalAge;
    return `${weeks} ${weeks === 1 ? "semana" : "semanas"} e ${days} ${days === 1 ? "dia" : "dias"}; DPP ${isoDatePtBr(result.value.estimatedDueDate)}`;
  },
};
