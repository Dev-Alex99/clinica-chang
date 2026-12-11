import { z } from "zod";

/**
 * Declarative formulas of an ultrasound exam definition (spec 04, D8): closed arithmetic
 * expressions over the definition's measurements — product, sum, quotient, difference, constant
 * and rounding — enough for the ellipsoid volume, the amniotic fluid index, the resistive index
 * and velocity ratios. A small interpreter evaluates them; nothing is ever passed to `eval`.
 * A published regression (Hadlock, Robinson) is a calculator of the registry, not a formula.
 *
 * Results are shown while the doctor types and may be quoted in the text, but are never stored
 * as observations of their own (D5). Pending clinical validation (Dra. Adalfa).
 */

/** Ellipsoid volume factor (π/6 ≈ 0.523): length × width × depth × 0.523. Pending clinical validation. */
export const ELLIPSOID_FACTOR = 0.523;

export type FormulaExpression =
  | { readonly op: "measurement"; readonly id: string }
  | { readonly op: "formula"; readonly id: string }
  | { readonly op: "constant"; readonly value: number }
  | { readonly op: "sum" | "product"; readonly args: readonly FormulaExpression[] }
  | {
      readonly op: "difference" | "quotient";
      readonly left: FormulaExpression;
      readonly right: FormulaExpression;
    }
  | { readonly op: "round"; readonly decimals: number; readonly arg: FormulaExpression };

const MAX_ROUND_DECIMALS = 4;

export const formulaExpressionSchema: z.ZodType<FormulaExpression> = z.lazy(() =>
  z.union([
    z.object({ op: z.literal("measurement"), id: z.string().min(1) }).strict(),
    z.object({ op: z.literal("formula"), id: z.string().min(1) }).strict(),
    z.object({ op: z.literal("constant"), value: z.number().finite() }).strict(),
    z
      .object({
        op: z.enum(["sum", "product"]),
        args: z.array(formulaExpressionSchema).min(2).max(12),
      })
      .strict(),
    z
      .object({
        op: z.enum(["difference", "quotient"]),
        left: formulaExpressionSchema,
        right: formulaExpressionSchema,
      })
      .strict(),
    z
      .object({
        op: z.literal("round"),
        decimals: z.number().int().min(0).max(MAX_ROUND_DECIMALS),
        arg: formulaExpressionSchema,
      })
      .strict(),
  ]),
);

/** The values a formula reads: a measurement or an earlier formula of the definition, `null` when absent. */
export interface FormulaInputs {
  readonly measurement: (id: string) => number | null;
  readonly formula: (id: string) => number | null;
}

export type FormulaResult =
  | { readonly status: "OK"; readonly value: number }
  | { readonly status: "MISSING_INPUT"; readonly id: string }
  | { readonly status: "DIVISION_BY_ZERO" }
  | { readonly status: "NOT_FINITE" };

/** Half away from zero at `decimals`, read from the decimal text so 0.25 → 0.3 as a person rounds. */
export function roundHalfAwayFromZero(value: number, decimals: number): number {
  const magnitude = Math.abs(value);
  const text = String(magnitude);
  const rounded = text.includes("e")
    ? Math.round(magnitude * 10 ** decimals) / 10 ** decimals
    : Math.round(Number(`${text}e${decimals}`)) / 10 ** decimals;
  return value < 0 ? -rounded : rounded;
}

function ok(value: number): FormulaResult {
  return Number.isFinite(value) ? { status: "OK", value } : { status: "NOT_FINITE" };
}

function fold(
  args: readonly FormulaExpression[],
  inputs: FormulaInputs,
  combine: (accumulator: number, value: number) => number,
): FormulaResult {
  let accumulator: number | null = null;
  for (const arg of args) {
    const result = evaluateFormula(arg, inputs);
    if (result.status !== "OK") return result;
    accumulator = accumulator === null ? result.value : combine(accumulator, result.value);
  }
  return accumulator === null ? { status: "NOT_FINITE" } : ok(accumulator);
}

/** Evaluates `expression`; never returns `NaN` or an infinity. */
export function evaluateFormula(
  expression: FormulaExpression,
  inputs: FormulaInputs,
): FormulaResult {
  switch (expression.op) {
    case "measurement":
    case "formula": {
      const value =
        expression.op === "measurement"
          ? inputs.measurement(expression.id)
          : inputs.formula(expression.id);
      return value === null ? { status: "MISSING_INPUT", id: expression.id } : ok(value);
    }
    case "constant":
      return ok(expression.value);
    case "sum":
      return fold(expression.args, inputs, (a, b) => a + b);
    case "product":
      return fold(expression.args, inputs, (a, b) => a * b);
    case "difference":
    case "quotient": {
      const left = evaluateFormula(expression.left, inputs);
      if (left.status !== "OK") return left;
      const right = evaluateFormula(expression.right, inputs);
      if (right.status !== "OK") return right;
      if (expression.op === "difference") return ok(left.value - right.value);
      return right.value === 0 ? { status: "DIVISION_BY_ZERO" } : ok(left.value / right.value);
    }
    case "round": {
      const arg = evaluateFormula(expression.arg, inputs);
      return arg.status === "OK" ? ok(roundHalfAwayFromZero(arg.value, expression.decimals)) : arg;
    }
  }
}

/** Every measurement and formula id an expression reads, for the catalog's integrity checks. */
export function formulaReferences(expression: FormulaExpression): {
  measurements: string[];
  formulas: string[];
} {
  switch (expression.op) {
    case "measurement":
      return { measurements: [expression.id], formulas: [] };
    case "formula":
      return { measurements: [], formulas: [expression.id] };
    case "constant":
      return { measurements: [], formulas: [] };
    case "sum":
    case "product":
      return mergeReferences(expression.args.map(formulaReferences));
    case "difference":
    case "quotient":
      return mergeReferences([
        formulaReferences(expression.left),
        formulaReferences(expression.right),
      ]);
    case "round":
      return formulaReferences(expression.arg);
  }
}

function mergeReferences(parts: readonly { measurements: string[]; formulas: string[] }[]): {
  measurements: string[];
  formulas: string[];
} {
  return {
    measurements: parts.flatMap((part) => part.measurements),
    formulas: parts.flatMap((part) => part.formulas),
  };
}
