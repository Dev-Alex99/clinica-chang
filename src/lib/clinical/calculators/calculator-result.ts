/**
 * The outcome of a clinical calculator (spec 04, D5). A calculator never extrapolates: an input
 * outside the formula's validity interval answers `OUT_OF_RANGE` with the interval, in the unit
 * the input is given in, so the UI can say why no value is shown.
 */
export type CalculatorResult<Value, Input extends string> =
  | { readonly status: "OK"; readonly value: Value }
  | {
      readonly status: "OUT_OF_RANGE";
      readonly input: Input;
      readonly min: number;
      readonly max: number;
      /** UCUM unit of `min` and `max` (`mm`, `d`, `wk`, `g`). */
      readonly unit: string;
    }
  | { readonly status: "INVALID_INPUT"; readonly input: Input };
