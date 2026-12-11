import { describe, expect, it } from "vitest";
import { ELLIPSOID_FACTOR, evaluateFormula } from "./formula";
import type { FormulaExpression, FormulaInputs } from "./formula";

const m = (id: string): FormulaExpression => ({ op: "measurement", id });
const c = (value: number): FormulaExpression => ({ op: "constant", value });

/** Thyroid lobe volume by the ellipsoid: length × width × depth × 0.523 (cm → mL). */
const ELLIPSOID: FormulaExpression = {
  op: "round",
  decimals: 2,
  arg: { op: "product", args: [m("length"), m("width"), m("depth"), c(ELLIPSOID_FACTOR)] },
};

/** Resistive index: (PSV − EDV) / PSV. */
const RESISTIVE_INDEX: FormulaExpression = {
  op: "round",
  decimals: 2,
  arg: {
    op: "quotient",
    left: { op: "difference", left: m("psv"), right: m("edv") },
    right: m("psv"),
  },
};

/** Amniotic fluid index: the sum of the four quadrants. */
const AFI: FormulaExpression = {
  op: "round",
  decimals: 1,
  arg: { op: "sum", args: [m("q1"), m("q2"), m("q3"), m("q4")] },
};

function inputs(
  values: Readonly<Record<string, number>>,
  formulas: Readonly<Record<string, number>> = {},
): FormulaInputs {
  return { measurement: (id) => values[id] ?? null, formula: (id) => formulas[id] ?? null };
}

describe("declarative formula interpreter", () => {
  it.each([
    ["ellipsoid 4.5 × 1.6 × 1.8 cm", ELLIPSOID, { length: 4.5, width: 1.6, depth: 1.8 }, 6.78],
    ["ellipsoid 5.0 × 2.0 × 2.0 cm", ELLIPSOID, { length: 5, width: 2, depth: 2 }, 10.46],
    ["resistive index 120 / 30 cm/s", RESISTIVE_INDEX, { psv: 120, edv: 30 }, 0.75],
    ["resistive index 85 / 0 cm/s", RESISTIVE_INDEX, { psv: 85, edv: 0 }, 1],
    ["AFI 3.2 + 4.1 + 2.7 + 5.0 cm", AFI, { q1: 3.2, q2: 4.1, q3: 2.7, q4: 5 }, 15],
    [
      "ICA/CCA ratio 250 / 80",
      { op: "round", decimals: 1, arg: { op: "quotient", left: m("ica"), right: m("cca") } },
      { ica: 250, cca: 80 },
      3.1,
    ],
  ] as const)("computes %s", (_name, expression, values, expected) => {
    expect(evaluateFormula(expression, inputs(values))).toEqual({ status: "OK", value: expected });
  });

  it("rounds half away from zero at the declared decimals", () => {
    expect(evaluateFormula({ op: "round", decimals: 1, arg: c(0.25) }, inputs({}))).toEqual({
      status: "OK",
      value: 0.3,
    });
    expect(evaluateFormula({ op: "round", decimals: 0, arg: c(2.5) }, inputs({}))).toEqual({
      status: "OK",
      value: 3,
    });
  });

  it("reads another formula's value by its id (total thyroid volume)", () => {
    const total: FormulaExpression = {
      op: "round",
      decimals: 2,
      arg: {
        op: "sum",
        args: [
          { op: "formula", id: "right" },
          { op: "formula", id: "left" },
        ],
      },
    };
    expect(evaluateFormula(total, inputs({}, { right: 6.78, left: 5.1 }))).toEqual({
      status: "OK",
      value: 11.88,
    });
  });

  it("answers a typed division by zero instead of NaN or Infinity", () => {
    expect(evaluateFormula(RESISTIVE_INDEX, inputs({ psv: 0, edv: 0 }))).toEqual({
      status: "DIVISION_BY_ZERO",
    });
    expect(evaluateFormula({ op: "quotient", left: c(1), right: c(0) }, inputs({}))).toEqual({
      status: "DIVISION_BY_ZERO",
    });
  });

  it("names the first missing measurement or formula", () => {
    expect(evaluateFormula(ELLIPSOID, inputs({ length: 4.5, depth: 1.8 }))).toEqual({
      status: "MISSING_INPUT",
      id: "width",
    });
    expect(evaluateFormula({ op: "formula", id: "right" }, inputs({}))).toEqual({
      status: "MISSING_INPUT",
      id: "right",
    });
  });

  it("refuses a result that is not a finite number", () => {
    expect(evaluateFormula({ op: "product", args: [c(1e200), c(1e200)] }, inputs({}))).toEqual({
      status: "NOT_FINITE",
    });
  });
});
