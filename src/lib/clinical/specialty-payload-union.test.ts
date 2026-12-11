import { describe, expect, it } from "vitest";
import { z } from "zod";
import { clinicaGeralPayloadSchema, specialtyPayloadSchema } from "./clinical-schemas";
import {
  payloadVariant,
  specialtyPayloadUnion,
  versionedPayloadSchema,
} from "./specialty-payload-union";

/** A form version that exists only in this test: the `{ specialty, schemaVersion, values }` envelope. */
const generalV2 = versionedPayloadSchema(
  "CLINICA_GERAL",
  2,
  z.object({ followUpDays: z.number().int().min(0, "Retorno não pode ser negativo.").nullable() }),
);

type GeneralV1OrV2 = z.output<typeof clinicaGeralPayloadSchema> | z.output<typeof generalV2>;
type GeneralV1OrV2Input = z.input<typeof clinicaGeralPayloadSchema> | z.input<typeof generalV2>;

const unionWithV2 = specialtyPayloadUnion<GeneralV1OrV2, GeneralV1OrV2Input>([
  payloadVariant(clinicaGeralPayloadSchema),
  payloadVariant(generalV2),
]);

describe("specialty payload versions (spec 04, D5)", () => {
  it("reads a flat v1 payload exactly as before, defaults and unknown keys included", () => {
    expect(
      specialtyPayloadSchema.parse({
        specialty: "ALERGOLOGIA",
        schemaVersion: 1,
        anaphylaxisActionPlan: "  Adrenalina IM.  ",
        stray: true,
      }),
    ).toEqual({
      specialty: "ALERGOLOGIA",
      schemaVersion: 1,
      triggers: [],
      prickTestResults: [],
      anaphylaxisActionPlan: "Adrenalina IM.",
    });
  });

  it("keeps the pt-BR message and path of a field of the chosen version", () => {
    const result = z.object({ specialtyPayload: specialtyPayloadSchema }).safeParse({
      specialtyPayload: { specialty: "ULTRASSONOGRAFIA", schemaVersion: 1, examType: "" },
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map(({ path, message }) => ({ path, message }))).toEqual([
      { path: ["specialtyPayload", "examType"], message: "Tipo de exame é obrigatório." },
    ]);
  });

  it("refuses a form version the code does not know, and an unknown specialty", () => {
    const unknownVersion = specialtyPayloadSchema.safeParse({
      specialty: "CLINICA_GERAL",
      schemaVersion: 9,
    });
    const unknownSpecialty = specialtyPayloadSchema.safeParse({
      specialty: "PSICOLOGIA",
      schemaVersion: 1,
    });

    expect(unknownVersion.error?.issues.map(({ path, message }) => ({ path, message }))).toEqual([
      { path: ["schemaVersion"], message: "Versão do formulário não suportada." },
    ]);
    expect(unknownSpecialty.error?.issues.map(({ path }) => path)).toEqual([["specialty"]]);
  });

  it("reads v1 flat and v2 envelope payloads of the same specialty side by side", () => {
    expect(
      unionWithV2.parse({ specialty: "CLINICA_GERAL", schemaVersion: 1, followUpDays: 30 }),
    ).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      followUpDays: 30,
    });
    expect(
      unionWithV2.parse({
        specialty: "CLINICA_GERAL",
        schemaVersion: 2,
        values: { followUpDays: 7 },
      }),
    ).toEqual({ specialty: "CLINICA_GERAL", schemaVersion: 2, values: { followUpDays: 7 } });
  });

  it("refuses a v2 envelope with fields outside `values`, and reports a value at its path", () => {
    const outside = unionWithV2.safeParse({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: { followUpDays: 7 },
      followUpDays: 7,
    });
    const negative = unionWithV2.safeParse({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: { followUpDays: -1 },
    });

    expect(outside.success).toBe(false);
    expect(negative.error?.issues.map(({ path, message }) => ({ path, message }))).toEqual([
      { path: ["values", "followUpDays"], message: "Retorno não pode ser negativo." },
    ]);
  });

  it("keeps the single-object immunotherapy and the free-text anaphylaxis plan in Alergologia v1 only", () => {
    // Spec 04, D7: v2 records them in `immunotherapy_courses` and the ANAPHYLAXIS_ACTION_PLAN document.
    const v2Values = { triggers: [], prickTest: null };
    expect(
      specialtyPayloadSchema.parse({
        specialty: "ALERGOLOGIA",
        schemaVersion: 2,
        values: v2Values,
      }),
    ).toEqual({
      specialty: "ALERGOLOGIA",
      schemaVersion: 2,
      values: v2Values,
    });
    for (const legacy of [
      {
        immunotherapyProtocol: {
          vaccineName: "Ácaros",
          dose: "0,1 mL",
          nextDoseDate: "2027-01-05",
        },
      },
      { anaphylaxisActionPlan: "Adrenalina IM." },
      { immunotherapyProtocol: null, anaphylaxisActionPlan: null },
    ]) {
      const result = specialtyPayloadSchema.safeParse({
        specialty: "ALERGOLOGIA",
        schemaVersion: 2,
        values: { ...v2Values, ...legacy },
      });
      expect(result.error?.issues.map(({ message }) => message)).toEqual([
        "Campo não permitido no formulário de Alergologia.",
      ]);
    }
  });

  it("refuses two variants with the same specialty and version", () => {
    expect(() =>
      specialtyPayloadUnion([
        payloadVariant(clinicaGeralPayloadSchema),
        payloadVariant(clinicaGeralPayloadSchema),
      ]),
    ).toThrow("CLINICA_GERAL v1");
  });
});
