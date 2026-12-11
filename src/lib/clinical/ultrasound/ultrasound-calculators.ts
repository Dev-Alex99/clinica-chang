import type { CalculatorId } from "../calculators/calculator-registry";
import type { CalculatorResult } from "../calculators/calculator-result";
import {
  estimatedFetalWeightByHadlock,
  gestationalAgeByCombinedBiometry,
  gestationalAgeByCrownRumpLength,
  gestationalAgeByFetalBiometry,
  gestationalAgeByLmp,
} from "../calculators/obstetric-calculators";
import { datePtBr } from "./date-field";
import type { FetalBiometry, GestationalAge } from "../calculators/obstetric-calculators";

/**
 * The calculators of the registry an ultrasound exam definition may cite by id (spec 04, D8):
 * those whose inputs are measurements of the exam, each given in millimetres, or date fields of
 * the exam (GA by the LMP, ticket 14b). A definition binds every input to one of its measurements
 * or date fields; a new exam type that uses them needs no code. A new
 * published formula is one more pure function in the registry, with its table test, and one more
 * entry here.
 */

export type UltrasoundCalculatorOutcome =
  | { readonly status: "OK"; readonly textPt: string }
  | { readonly status: "MISSING_INPUT"; readonly input: string }
  | {
      readonly status: "OUT_OF_RANGE";
      readonly input: string;
      readonly min: number;
      readonly max: number;
      readonly unit: string;
    }
  | { readonly status: "INVALID_INPUT"; readonly input: string };

type UltrasoundCalculator =
  | {
      /** Every input is a measurement in millimetres (UCUM `mm`). */
      readonly inputKind: "MILLIMETRES";
      readonly inputs: readonly string[];
      readonly evaluate: (inputs: Readonly<Record<string, number>>) => UltrasoundCalculatorOutcome;
    }
  | {
      /** Every input is a date field of the definition, `YYYY-MM-DD`. */
      readonly inputKind: "DATE";
      readonly inputs: readonly string[];
      readonly evaluate: (inputs: Readonly<Record<string, string>>) => UltrasoundCalculatorOutcome;
    };

const INTEGER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

function gestationalAgeText(age: GestationalAge): string {
  return `${String(age.weeks)} semanas e ${String(age.days)} ${age.days === 1 ? "dia" : "dias"}`;
}

function outcomeOf<Value, Input extends string>(
  result: CalculatorResult<Value, Input>,
  text: (value: Value) => string,
): UltrasoundCalculatorOutcome {
  switch (result.status) {
    case "OK":
      return { status: "OK", textPt: text(result.value) };
    case "OUT_OF_RANGE":
      return {
        status: "OUT_OF_RANGE",
        input: result.input,
        min: result.min,
        max: result.max,
        unit: result.unit,
      };
    case "INVALID_INPUT":
      return { status: "INVALID_INPUT", input: result.input };
  }
}

const BIOMETRY_INPUTS = [
  "biparietalDiameterMm",
  "headCircumferenceMm",
  "abdominalCircumferenceMm",
  "femurLengthMm",
] as const satisfies readonly (keyof FetalBiometry)[];

function biometryOf(inputs: Readonly<Record<string, number>>): FetalBiometry {
  return {
    biparietalDiameterMm: inputs["biparietalDiameterMm"] ?? Number.NaN,
    headCircumferenceMm: inputs["headCircumferenceMm"] ?? Number.NaN,
    abdominalCircumferenceMm: inputs["abdominalCircumferenceMm"] ?? Number.NaN,
    femurLengthMm: inputs["femurLengthMm"] ?? Number.NaN,
  };
}

function singleBiometry(parameter: "BPD" | "HC" | "AC" | "FL"): UltrasoundCalculator {
  return {
    inputKind: "MILLIMETRES",
    inputs: ["valueMm"],
    evaluate: (inputs) =>
      outcomeOf(
        gestationalAgeByFetalBiometry({ parameter, valueMm: inputs["valueMm"] ?? Number.NaN }),
        gestationalAgeText,
      ),
  };
}

export const ULTRASOUND_CALCULATORS: Readonly<Partial<Record<CalculatorId, UltrasoundCalculator>>> =
  {
    naegele_lmp: {
      inputKind: "DATE",
      inputs: ["lmp", "referenceDate"],
      evaluate: (inputs) =>
        outcomeOf(
          gestationalAgeByLmp({
            lmp: inputs["lmp"] ?? "",
            referenceDate: inputs["referenceDate"] ?? "",
          }),
          (dating) =>
            `${gestationalAgeText(dating.gestationalAge)}; DPP ${datePtBr(dating.estimatedDueDate)}`,
        ),
    },
    robinson_crl: {
      inputKind: "MILLIMETRES",
      inputs: ["crownRumpLengthMm"],
      evaluate: (inputs) =>
        outcomeOf(
          gestationalAgeByCrownRumpLength({
            crownRumpLengthMm: inputs["crownRumpLengthMm"] ?? Number.NaN,
          }),
          gestationalAgeText,
        ),
    },
    hadlock_ga_bpd: singleBiometry("BPD"),
    hadlock_ga_hc: singleBiometry("HC"),
    hadlock_ga_ac: singleBiometry("AC"),
    hadlock_ga_fl: singleBiometry("FL"),
    hadlock_ga_combined: {
      inputKind: "MILLIMETRES",
      inputs: BIOMETRY_INPUTS,
      evaluate: (inputs) =>
        outcomeOf(gestationalAgeByCombinedBiometry(biometryOf(inputs)), gestationalAgeText),
    },
    hadlock_efw: {
      inputKind: "MILLIMETRES",
      inputs: BIOMETRY_INPUTS,
      evaluate: (inputs) =>
        outcomeOf(
          estimatedFetalWeightByHadlock(biometryOf(inputs)),
          (weight) => `${INTEGER_PT_BR.format(weight.grams)} g`,
        ),
    },
  };

/**
 * Runs a cited calculator over the values of its bound measurements or date fields (`null` when
 * not typed). An unknown id or a missing value answers without calling the formula; a value of the
 * wrong kind is an invalid input.
 */
export function evaluateUltrasoundCalculator(
  calculatorId: CalculatorId,
  values: Readonly<Record<string, number | string | null>>,
): UltrasoundCalculatorOutcome {
  const calculator = ULTRASOUND_CALCULATORS[calculatorId];
  if (calculator === undefined) {
    throw new Error(`Calculator ${calculatorId} cannot be cited by an ultrasound exam definition`);
  }
  const missing = calculator.inputs.find(
    (input) => values[input] === null || values[input] === undefined,
  );
  if (missing !== undefined) return { status: "MISSING_INPUT", input: missing };
  if (calculator.inputKind === "DATE") {
    const dates: Record<string, string> = {};
    for (const input of calculator.inputs) {
      const value = values[input];
      if (typeof value !== "string") return { status: "INVALID_INPUT", input };
      dates[input] = value;
    }
    return calculator.evaluate(dates);
  }
  const numbers: Record<string, number> = {};
  for (const input of calculator.inputs) {
    const value = values[input];
    if (typeof value !== "number") return { status: "INVALID_INPUT", input };
    numbers[input] = value;
  }
  return calculator.evaluate(numbers);
}
