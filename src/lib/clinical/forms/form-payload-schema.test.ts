import { describe, expect, it } from "vitest";
import type { FormDefinition, FormPatientContext } from "./form-definition";
import { formPayloadSchema, formValuesSchema } from "./form-payload-schema";

/** A definition that exists only in this test, with one field of each kind and each visibility rule. */
const TEST_FORM: FormDefinition<"CLINICA_GERAL", 99> = {
  key: "CLINICA_GERAL",
  version: 99,
  sections: [
    {
      id: "main",
      titlePt: "Principal",
      fields: [
        { kind: "quantity", id: "weight", labelPt: "Peso", observationCode: "WEIGHT" },
        {
          kind: "quantity",
          id: "returnDays",
          labelPt: "Retorno (dias)",
          unit: "d",
          min: 0,
          max: 365,
          decimals: 0,
        },
        {
          kind: "coded",
          id: "feeding",
          labelPt: "Aleitamento",
          options: [
            { code: "EXCLUSIVE", labelPt: "Exclusivo" },
            { code: "MIXED", labelPt: "Misto" },
          ],
        },
        {
          kind: "coded",
          id: "symptoms",
          labelPt: "Sintomas",
          multiple: true,
          options: [
            { code: "FEVER", labelPt: "Febre" },
            { code: "COUGH", labelPt: "Tosse" },
          ],
        },
        { kind: "date", id: "lastPeriod", labelPt: "DUM" },
        { kind: "text", id: "notes", labelPt: "Notas", maxLength: 10, copyForward: true },
        {
          kind: "checklist",
          id: "reviewed",
          labelPt: "Revisado",
          items: [
            { id: "skin", labelPt: "Pele" },
            { id: "eyes", labelPt: "Olhos" },
          ],
        },
        {
          kind: "computed",
          id: "dating",
          labelPt: "IG pela DUM",
          compute: "naegele_lmp",
          inputs: { lmp: "lastPeriod" },
        },
        {
          kind: "repeatable",
          id: "pregnancies",
          labelPt: "Gestações",
          maxItems: 2,
          fields: [
            { kind: "date", id: "endedOn", labelPt: "Data" },
            { kind: "text", id: "outcome", labelPt: "Desfecho", maxLength: 20, copyForward: false },
          ],
        },
        {
          kind: "quantity",
          id: "headCircumference",
          labelPt: "PC",
          observationCode: "HEAD_CIRCUMFERENCE",
          visibility: { maxAgeDays: 730 },
        },
        {
          kind: "text",
          id: "adultNote",
          labelPt: "Adulto",
          maxLength: 50,
          copyForward: false,
          visibility: { minAgeDays: 6570 },
        },
      ],
    },
    {
      id: "gyn",
      titlePt: "Gineco",
      visibility: { sex: "FEMALE" },
      fields: [
        { kind: "text", id: "menarche", labelPt: "Menarca", maxLength: 50, copyForward: false },
      ],
    },
  ],
};

const ADULT_MAN: FormPatientContext = { ageDays: 40 * 365, sex: "MALE" };
const ADULT_WOMAN: FormPatientContext = { ageDays: 40 * 365, sex: "FEMALE" };
const BABY: FormPatientContext = { ageDays: 200, sex: "MALE" };

function issuesOf(
  values: unknown,
  patient?: FormPatientContext,
): Array<{ path: string; message: string }> {
  const result = formValuesSchema(TEST_FORM, patient).safeParse(values);
  return result.success
    ? []
    : result.error.issues.map(({ path, message }) => ({ path: path.join("."), message }));
}

describe("formPayloadSchema: the compiled schema of a form definition (spec 04, D5)", () => {
  it.each([
    ["quantity from the catalog, rounded to its decimals", { weight: 70.456 }, { weight: 70.46 }],
    ["quantity declared by the field", { returnDays: 30 }, { returnDays: 30 }],
    ["single coded answer", { feeding: "MIXED" }, { feeding: "MIXED" }],
    ["multiple coded answers", { symptoms: ["FEVER", "COUGH"] }, { symptoms: ["FEVER", "COUGH"] }],
    ["date", { lastPeriod: "2026-10-01" }, { lastPeriod: "2026-10-01" }],
    ["text, trimmed", { notes: "  ok  " }, { notes: "ok" }],
    ["blank text becomes null", { notes: "   " }, { notes: null }],
    ["checklist", { reviewed: ["eyes"] }, { reviewed: ["eyes"] }],
    [
      "repeatable entries",
      { pregnancies: [{ endedOn: "2020-01-02", outcome: "Parto" }] },
      { pregnancies: [{ endedOn: "2020-01-02", outcome: "Parto" }] },
    ],
    ["a cleared field", { weight: null, feeding: null }, { weight: null, feeding: null }],
  ])("accepts a %s", (_case, values, expected) => {
    expect(formValuesSchema(TEST_FORM).parse(values)).toEqual(expected);
  });

  it.each([
    [
      "a quantity below the catalog's plausible range",
      { weight: 0.1 },
      "weight",
      "Peso deve estar entre 0,2 e 500 kg.",
    ],
    [
      "a fractional quantity of a whole-number field",
      { returnDays: 1.5 },
      "returnDays",
      "Retorno (dias) deve ser um número inteiro.",
    ],
    ["a quantity that is not a number", { weight: "70" }, "weight", "Peso deve ser um número."],
    [
      "an answer outside the options",
      { feeding: "FORMULA" },
      "feeding",
      "Aleitamento: opção inválida.",
    ],
    [
      "a repeated answer of a multiple field",
      { symptoms: ["FEVER", "FEVER"] },
      "symptoms",
      "Sintomas: opção repetida.",
    ],
    [
      "an impossible date",
      { lastPeriod: "2026-02-30" },
      "lastPeriod",
      "DUM deve ser uma data válida (AAAA-MM-DD).",
    ],
    [
      "a text longer than its limit",
      { notes: "12345678901" },
      "notes",
      "Notas deve ter no máximo 10 caracteres.",
    ],
    ["an unknown checklist item", { reviewed: ["ears"] }, "reviewed", "Revisado: item inválido."],
    [
      "a computed value, which is never stored",
      { dating: "12s" },
      "dating",
      "IG pela DUM é calculado e não é salvo.",
    ],
    [
      "more entries than a repeatable allows",
      { pregnancies: [{}, {}, {}] },
      "pregnancies",
      "Gestações permite no máximo 2 itens.",
    ],
    [
      "an invalid sub-field of an entry",
      { pregnancies: [{ outcome: "x".repeat(21) }] },
      "pregnancies.0.outcome",
      "Desfecho deve ter no máximo 20 caracteres.",
    ],
    [
      "a field the form does not have",
      { vitals: {} },
      "vitals",
      "Campo não existe neste formulário.",
    ],
  ])("refuses %s", (_case, values, path, message) => {
    expect(issuesOf(values)).toEqual([{ path, message }]);
  });

  it.each([
    [
      "an age-bounded field past its age",
      { headCircumference: 45 },
      ADULT_MAN,
      "headCircumference",
    ],
    ["an age-bounded field before its age", { adultNote: "x" }, BABY, "adultNote"],
    ["a field of a section for another sex", { menarche: "12 anos" }, ADULT_MAN, "menarche"],
  ])("refuses %s when the patient is known", (_case, values, patient, path) => {
    expect(issuesOf(values, patient)).toEqual([
      { path, message: "Campo não se aplica a este paciente." },
    ]);
  });

  it.each([
    ["an age-bounded field within its age", { headCircumference: 45 }, BABY],
    ["a field of a section for the patient's sex", { menarche: "12 anos" }, ADULT_WOMAN],
    ["a hidden field left empty", { headCircumference: null, menarche: null }, ADULT_MAN],
  ])("accepts %s", (_case, values, patient) => {
    expect(issuesOf(values, patient)).toEqual([]);
  });

  it("wraps the values in the versioned envelope of the form", () => {
    const schema = formPayloadSchema(TEST_FORM);

    expect(
      schema.parse({ specialty: "CLINICA_GERAL", schemaVersion: 99, values: { returnDays: 7 } }),
    ).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 99,
      values: { returnDays: 7 },
    });
    expect(
      schema.safeParse({ specialty: "CLINICA_GERAL", schemaVersion: 99, values: {}, returnDays: 7 })
        .success,
    ).toBe(false);
  });
});
