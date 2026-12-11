import { describe, expect, it } from "vitest";
import { CALCULATOR_IDS } from "../calculators/calculator-registry";
import { specialtyPayloadSchema } from "../clinical-schemas";
import { SPECIALTY_COPY_FORWARD_SECTIONS } from "../copy-forward";
import { OBSERVATION_CODE_SEEDS } from "../observation-codes";
import { createDefaultSpecialtyPayload, MEDICAL_FORM_KEYS } from "../specialty-form-key";
import { allFields } from "./form-definition";
import type { FormField } from "./form-definition";
import { COMPUTED_FIELD_EVALUATORS } from "./form-computations";
import { formValuesSchema } from "./form-payload-schema";
import { CURRENT_FORM_DEFINITIONS, FORM_DEFINITIONS } from "./form-registry";

const CATALOG = new Map(OBSERVATION_CODE_SEEDS.map((seed) => [seed.code, seed]));

/** The observation code a field projects to, with the value type the catalog must give it. */
function projectedCode(
  field: FormField,
): { readonly code: string; readonly valueType: string } | undefined {
  switch (field.kind) {
    case "quantity":
      return field.observationCode === undefined
        ? undefined
        : { code: field.observationCode, valueType: "QUANTITY" };
    case "coded":
      return field.observationCode === undefined
        ? undefined
        : { code: field.observationCode, valueType: "CODED" };
    case "date":
      return field.observationCode === undefined
        ? undefined
        : { code: field.observationCode, valueType: "DATE" };
    default:
      return undefined;
  }
}

describe.each(
  FORM_DEFINITIONS.map(
    (definition) => [`${definition.key} v${definition.version}`, definition] as const,
  ),
)("form definition %s (spec 04, D5)", (_name, definition) => {
  const fields = allFields(definition.sections.flatMap((section) => section.fields));

  it("cites only observation codes of the catalog, with the value type of the field", () => {
    for (const field of fields) {
      const projected = projectedCode(field);
      if (projected === undefined) continue;
      expect(CATALOG.get(projected.code)?.valueType, `${field.id} → ${projected.code}`).toBe(
        projected.valueType,
      );
    }
  });

  it("offers only answers of the catalog in a coded field with an observation code", () => {
    for (const field of fields) {
      if (field.kind !== "coded" || field.observationCode === undefined) continue;
      const answers = (CATALOG.get(field.observationCode)?.answers ?? []).map(
        (answer) => answer.code,
      );
      expect(
        field.options.map((option) => option.code).filter((code) => !answers.includes(code)),
      ).toEqual([]);
    }
  });

  it("cites only registered calculators that the renderer can evaluate", () => {
    for (const field of fields) {
      if (field.kind !== "computed") continue;
      expect(CALCULATOR_IDS).toContain(field.compute);
      expect(COMPUTED_FIELD_EVALUATORS[field.compute], field.compute).toBeDefined();
    }
  });

  it("has unique field ids and copies forward only the text sections its form declares", () => {
    const topLevel = definition.sections.flatMap((section) =>
      section.fields.map((field) => field.id),
    );
    expect(new Set(topLevel).size).toBe(topLevel.length);
    const copied = fields.flatMap((field) =>
      field.kind === "text" && field.copyForward ? [field.id] : [],
    );
    expect(SPECIALTY_COPY_FORWARD_SECTIONS[definition.key]).toEqual(expect.arrayContaining(copied));
  });

  it("compiles, and its empty payload is a valid specialty payload", () => {
    expect(formValuesSchema(definition).parse({})).toEqual({});
    expect(
      specialtyPayloadSchema.parse({
        specialty: definition.key,
        schemaVersion: definition.version,
        values: {},
      }),
    ).toEqual({ specialty: definition.key, schemaVersion: definition.version, values: {} });
  });
});

describe("form registry", () => {
  it("publishes each (form, version) once and starts new prontuários on the current version", () => {
    const keys = FORM_DEFINITIONS.map((definition) => `${definition.key} v${definition.version}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const formKey of MEDICAL_FORM_KEYS) {
      const current = CURRENT_FORM_DEFINITIONS[formKey];
      if (current === undefined) continue;
      expect(createDefaultSpecialtyPayload(formKey)).toEqual({
        specialty: formKey,
        schemaVersion: current.version,
        values: {},
      });
    }
  });

  it("starts a new Clínica Geral prontuário on v2, without vitals", () => {
    expect(createDefaultSpecialtyPayload("CLINICA_GERAL")).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: {},
    });
  });
});
