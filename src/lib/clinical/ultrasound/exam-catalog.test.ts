import { describe, expect, it } from "vitest";
import { CALCULATOR_IDS } from "../calculators/calculator-registry";
import { OBSERVATION_CODE_SEEDS } from "../observation-codes";
import {
  SHIPPED_ULTRASOUND_EXAM_DEFINITIONS,
  currentUltrasoundExamDefinitions,
  ultrasoundExamDefinition,
  ultrasoundObservationCodeSeeds,
} from "./exam-catalog";
import { testUltrasoundDefinition } from "@/test/fixtures/ultrasound-test-definition";
import {
  MAX_QUALIFIER_LENGTH,
  measurementQualifier,
  ultrasoundExamDefinitionSchema,
} from "./exam-definition";
import type { UltrasoundExamDefinition } from "./exam-definition";
import { ABDOMEN_TOTAL_V1 } from "./definitions/abdomen-total-v1";

const DEFINITIONS = SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.map(
  (definition) => [`${definition.key} v${String(definition.version)}`, definition] as const,
);

function ruleClassification(rule: unknown) {
  return {
    kind: "categorical",
    id: "graded",
    labelPt: "Graduação",
    groupId: null,
    categories: [{ code: "A", labelPt: "A", descriptionPt: "A.", recommendationPt: null }],
    proposalRules: [rule],
  };
}

describe("ultrasound exam catalogue integrity", () => {
  it("ships at least 20 exam definitions, the spec 04 success metric", () => {
    expect(SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.length).toBeGreaterThanOrEqual(20);
    // Each one a distinct (key, version): a type with no code of its own.
    const keys = new Set(
      SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.map(
        (definition) => `${definition.key}@${String(definition.version)}`,
      ),
    );
    expect(keys.size).toBe(SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.length);
  });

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
    expect(
      parsed.success
        ? []
        : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    ).toEqual([]);
  });

  it.each(DEFINITIONS)("%s cites only registered calculators", (_name, definition) => {
    for (const citation of definition.calculators) {
      expect(CALCULATOR_IDS).toContain(citation.calculatorId);
    }
  });

  it.each(DEFINITIONS)(
    "%s gives every measurement a valid code and qualifier",
    (_name, definition) => {
      for (const measurement of definition.measurements) {
        expect(measurement.observationCode.length).toBeLessThanOrEqual(40);
        const group = definition.groups.find((candidate) => candidate.id === measurement.groupId);
        const qualifier = measurementQualifier(definition, measurement, group?.maxItems ?? null);
        expect(qualifier?.length ?? 0).toBeLessThanOrEqual(MAX_QUALIFIER_LENGTH);
      }
    },
  );

  it("ships every code the definitions declare in the bootstrap's observation codes, as ULTRASOUND", () => {
    const shipped = new Map(OBSERVATION_CODE_SEEDS.map((seed) => [seed.code, seed]));
    for (const seed of ultrasoundObservationCodeSeeds(SHIPPED_ULTRASOUND_EXAM_DEFINITIONS)) {
      expect(shipped.get(seed.code)).toEqual(seed);
      expect(seed.category).toBe("ULTRASOUND");
      // A measurement has a unit; a coded field has its closed answers instead.
      expect(seed.valueType === "QUANTITY" ? seed.ucum : seed.answers).not.toBeNull();
    }
  });

  it("refuses two definitions that declare one code differently", () => {
    const [kidney] = ABDOMEN_TOTAL_V1.measurements.filter(
      (measurement) => measurement.observationCode === "USG_KIDNEY_LENGTH",
    );
    if (kidney === undefined) throw new Error("fixture");
    const conflicting = {
      ...ABDOMEN_TOTAL_V1,
      key: "renal",
      measurements: [{ ...kidney, ucum: "mm" }],
    };
    expect(() => ultrasoundObservationCodeSeeds([ABDOMEN_TOTAL_V1, conflicting])).toThrow(
      /USG_KIDNEY_LENGTH/,
    );
  });

  it.each([
    [
      "an unknown calculator",
      { calculators: [{ calculatorId: "made_up", inputs: {}, groupId: null }] },
      /Calculadora desconhecida/,
    ],
    [
      "a formula reading an unknown measurement",
      {
        formulas: [
          {
            id: "f",
            labelPt: "F",
            ucum: "cm",
            expression: { op: "measurement", id: "nope" },
            groupId: null,
          },
        ],
      },
      /unknown measurement nope/,
    ],
    [
      "a formula reading a later formula",
      {
        formulas: [
          {
            id: "a",
            labelPt: "A",
            ucum: "cm",
            expression: { op: "formula", id: "b" },
            groupId: null,
          },
          {
            id: "b",
            labelPt: "B",
            ucum: "cm",
            expression: { op: "constant", value: 1 },
            groupId: null,
          },
        ],
      },
      /not declared before it/,
    ],
    [
      "a calculator with a wrong binding",
      {
        calculators: [
          { calculatorId: "robinson_crl", inputs: { valueMm: "spleen_length" }, groupId: null },
        ],
      },
      /binds valueMm instead of crownRumpLengthMm/,
    ],
    [
      "a date calculator reading a field the definition does not declare",
      {
        calculators: [
          {
            calculatorId: "naegele_lmp",
            inputs: { lmp: "lmp", referenceDate: "exam_date" },
            groupId: null,
          },
        ],
      },
      /reads unknown date field lmp/,
    ],
    [
      "a proposal rule naming an unknown category",
      {
        classifications: [
          ruleClassification({
            category: "X",
            when: [{ source: "measurement", id: "spleen_length", op: "gt", value: 1 }],
          }),
        ],
      },
      /rule names unknown category X/,
    ],
    [
      "a proposal rule reading an unknown measurement",
      {
        classifications: [
          ruleClassification({
            category: "A",
            when: [{ source: "measurement", id: "nope", op: "gt", value: 1 }],
          }),
        ],
      },
      /rule reads unknown measurement nope/,
    ],
    [
      "a proposal rule reading an unknown coded field",
      {
        classifications: [
          ruleClassification({
            category: "A",
            when: [{ source: "coded", id: "nope", codes: ["YES"] }],
          }),
        ],
      },
      /rule reads unknown coded field nope/,
    ],
  ])("rejects a definition with %s", (_name, change, message) => {
    const parsed = ultrasoundExamDefinitionSchema.safeParse({ ...ABDOMEN_TOTAL_V1, ...change });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message).join("\n")).toMatch(message);
  });
});

describe("one code, one qualifier: the group's item label is part of the stored qualifier", () => {
  const base = testUltrasoundDefinition("D0B1E");
  const [length] = base.measurements;
  if (length === undefined) throw new Error("fixture");
  const withGroups = (groups: UltrasoundExamDefinition["groups"]) => ({
    ...base,
    groups,
    measurements: groups.map((group) => ({
      ...length,
      id: `${group.id}_length`,
      groupId: group.id,
    })),
    codedFields: [],
    formulas: [],
    classifications: [],
  });
  const issues = (input: unknown) => {
    const parsed = ultrasoundExamDefinitionSchema.safeParse(input);
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
  };

  it("accepts one code in two groups without a qualifier: the item labels keep them apart", () => {
    const definition = withGroups([
      { id: "right", itemLabelPt: "Lesão direita", maxItems: 3 },
      { id: "left", itemLabelPt: "Lesão esquerda", maxItems: 3 },
    ]);
    expect(issues(definition)).toEqual([]);
    const [right, left] = definition.measurements;
    if (right === undefined || left === undefined) throw new Error("fixture");
    expect([
      measurementQualifier(definition, right, 1),
      measurementQualifier(definition, left, 1),
    ]).toEqual(["Lesão direita 1", "Lesão esquerda 1"]);
  });

  it("refuses it when two groups number their items with the same label", () => {
    const definition = withGroups([
      { id: "right", itemLabelPt: "Lesão", maxItems: 3 },
      { id: "left", itemLabelPt: "Lesão", maxItems: 3 },
    ]);
    expect(issues(definition).join("\n")).toMatch(/Duplicate observation code and qualifier/);
  });
});
