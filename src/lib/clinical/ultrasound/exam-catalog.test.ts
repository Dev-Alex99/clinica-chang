import { describe, expect, it } from "vitest";
import { CALCULATOR_IDS } from "../calculators/calculator-registry";
import { OBSERVATION_CODE_SEEDS } from "../observation-codes";
import {
  SHIPPED_ULTRASOUND_EXAM_DEFINITIONS,
  currentUltrasoundExamDefinitions,
  ultrasoundExamDefinition,
  ultrasoundObservationCodeSeeds,
} from "./exam-catalog";
import { MAX_QUALIFIER_LENGTH, measurementQualifier, ultrasoundExamDefinitionSchema } from "./exam-definition";
import { ABDOMEN_TOTAL_V1 } from "./definitions/abdomen-total-v1";

const DEFINITIONS = SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.map((definition) => [
  `${definition.key} v${String(definition.version)}`,
  definition,
] as const);

describe("ultrasound exam catalogue integrity", () => {
  it("ships the three templates of before spec 04 as definitions", () => {
    expect(currentUltrasoundExamDefinitions().map((definition) => definition.namePt)).toEqual(
      expect.arrayContaining([
        "Ultrassonografia de Abdome Total",
        "Ultrassonografia da Tireoide",
        "Ultrassonografia Obstétrica",
      ]),
    );
    expect(ultrasoundExamDefinition("obstetric", 1)?.applicableSex).toBe("FEMALE");
  });

  it.each(DEFINITIONS)("%s passes its schema", (_name, definition) => {
    const parsed = ultrasoundExamDefinitionSchema.safeParse(definition);
    expect(parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toEqual([]);
  });

  it.each(DEFINITIONS)("%s cites only registered calculators", (_name, definition) => {
    for (const citation of definition.calculators) {
      expect(CALCULATOR_IDS).toContain(citation.calculatorId);
    }
  });

  it.each(DEFINITIONS)("%s gives every measurement a valid code and qualifier", (_name, definition) => {
    for (const measurement of definition.measurements) {
      expect(measurement.observationCode.length).toBeLessThanOrEqual(40);
      const group = definition.groups.find((candidate) => candidate.id === measurement.groupId);
      const qualifier = measurementQualifier(definition, measurement, group?.maxItems ?? null);
      expect(qualifier?.length ?? 0).toBeLessThanOrEqual(MAX_QUALIFIER_LENGTH);
    }
  });

  it("ships every code the definitions declare in the bootstrap's observation codes, as ULTRASOUND", () => {
    const shipped = new Map(OBSERVATION_CODE_SEEDS.map((seed) => [seed.code, seed]));
    for (const seed of ultrasoundObservationCodeSeeds(SHIPPED_ULTRASOUND_EXAM_DEFINITIONS)) {
      expect(shipped.get(seed.code)).toEqual(seed);
      expect(seed.category).toBe("ULTRASOUND");
      expect(seed.ucum).not.toBeNull();
    }
  });

  it("refuses two definitions that declare one code differently", () => {
    const [kidney] = ABDOMEN_TOTAL_V1.measurements.filter((measurement) => measurement.observationCode === "USG_KIDNEY_LENGTH");
    if (kidney === undefined) throw new Error("fixture");
    const conflicting = { ...ABDOMEN_TOTAL_V1, key: "renal", measurements: [{ ...kidney, ucum: "mm" }] };
    expect(() => ultrasoundObservationCodeSeeds([ABDOMEN_TOTAL_V1, conflicting])).toThrow(/USG_KIDNEY_LENGTH/);
  });

  it.each([
    ["an unknown calculator", { calculators: [{ calculatorId: "made_up", inputs: {}, groupId: null }] }, /Calculadora desconhecida/],
    [
      "a formula reading an unknown measurement",
      { formulas: [{ id: "f", labelPt: "F", ucum: "cm", expression: { op: "measurement", id: "nope" }, groupId: null }] },
      /unknown measurement nope/,
    ],
    [
      "a formula reading a later formula",
      {
        formulas: [
          { id: "a", labelPt: "A", ucum: "cm", expression: { op: "formula", id: "b" }, groupId: null },
          { id: "b", labelPt: "B", ucum: "cm", expression: { op: "constant", value: 1 }, groupId: null },
        ],
      },
      /not declared before it/,
    ],
    [
      "a calculator with a wrong binding",
      { calculators: [{ calculatorId: "robinson_crl", inputs: { valueMm: "spleen_length" }, groupId: null }] },
      /binds valueMm instead of crownRumpLengthMm/,
    ],
  ])("rejects a definition with %s", (_name, change, message) => {
    const parsed = ultrasoundExamDefinitionSchema.safeParse({ ...ABDOMEN_TOTAL_V1, ...change });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message).join("\n")).toMatch(message);
  });
});
