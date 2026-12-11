import { describe, expect, it } from "vitest";
import type { SpecialtyPayload } from "./clinical-schemas";
import { consultationObservations } from "./consultation-observations";

describe("consultationObservations: what signing a prontuário projects (spec 04, D5)", () => {
  it("projects the filled vital signs of the record, unqualified, in catalog order", () => {
    expect(
      consultationObservations({
        vitalSigns: {
          heartRate: 72,
          bpSystolic: 130,
          bpDiastolic: null,
          triageId: "0193a1b2-0000-7000-8000-000000000001",
        },
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
      }),
    ).toEqual([
      { code: "BP_SYSTOLIC", value: 130, qualifier: null },
      { code: "HEART_RATE", value: 72, qualifier: null },
    ]);
  });

  it("projects nothing from a v1 payload of any specialty, the legacy Clínica Geral vitals included", () => {
    const payloads: SpecialtyPayload[] = [
      { specialty: "CLINICA_GERAL", schemaVersion: 1, vitals: { heartRate: 80 }, followUpDays: 30 },
      {
        specialty: "ALERGOLOGIA",
        schemaVersion: 1,
        triggers: ["Ácaros"],
        prickTestResults: [{ allergen: "D. pteronyssinus", whealMm: 6, positive: true }],
      },
      {
        specialty: "ULTRASSONOGRAFIA",
        schemaVersion: 1,
        examType: "Ultrassonografia de Abdome Total",
        findingsByRegion: [{ region: "Fígado", description: "Dimensões normais." }],
      },
    ];

    for (const specialtyPayload of payloads) {
      expect(consultationObservations({ vitalSigns: null, specialtyPayload })).toEqual([]);
    }
  });
});
