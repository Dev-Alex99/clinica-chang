import { describe, expect, it } from "vitest";
import { ultrasoundExamDefinition } from "../exam-catalog";
import { computeFormulas, reportObservations } from "../report-evaluation";
import { newUltrasoundReportValues, ultrasoundReportValuesSchema } from "../report-payload";
import type { UltrasoundReportValues } from "../report-payload";
import { DOPPLER_ARTERIAL_LOWER_LIMBS_V1 } from "./doppler-arterial-lower-limbs-v1";

const DEFINITION = DOPPLER_ARTERIAL_LOWER_LIMBS_V1;

type Entry = readonly [measurementId: string, item: number | null, value: number];

function reportWith(entries: readonly Entry[], stenoses = 0): UltrasoundReportValues {
  return {
    ...newUltrasoundReportValues(DEFINITION),
    groupItems: { stenosis: stenoses },
    measurements: entries.map(([measurementId, item, value]) => ({ measurementId, item, value })),
  };
}

describe("Doppler arterial de membros inferiores v1", () => {
  it("is in the catalogue", () => {
    expect(ultrasoundExamDefinition("doppler_arterial_lower_limbs", 1)?.namePt).toBe(
      "Doppler Colorido Arterial de Membros Inferiores",
    );
  });

  it("projects the peak systolic velocity of each segment and side as separate observations", () => {
    const values = reportWith([
      ["right_common_femoral_psv", null, 110],
      ["left_common_femoral_psv", null, 95],
      ["right_popliteal_psv", null, 70],
      ["left_posterior_tibial_psv", null, 45],
    ]);
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);

    expect(reportObservations(DEFINITION, values)).toEqual([
      { code: "USG_ARTERIAL_PSV", value: 110, qualifier: "Artéria femoral comum direita" },
      { code: "USG_ARTERIAL_PSV", value: 95, qualifier: "Artéria femoral comum esquerda" },
      { code: "USG_ARTERIAL_PSV", value: 70, qualifier: "Artéria poplítea direita" },
      { code: "USG_ARTERIAL_PSV", value: 45, qualifier: "Artéria tibial posterior esquerda" },
    ]);
  });

  it("records the waveform of each segment and side as a coded observation (SVM/SVU 2020 nomenclature)", () => {
    const values: UltrasoundReportValues = {
      ...reportWith([]),
      codedValues: [
        { fieldId: "right_common_femoral_waveform", item: null, code: "MULTIPHASIC" },
        {
          fieldId: "left_posterior_tibial_waveform",
          item: null,
          code: "MONOPHASIC_LOW_RESISTANCE",
        },
      ],
    };
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);
    expect(reportObservations(DEFINITION, values)).toEqual([
      {
        code: "USG_ARTERIAL_WAVEFORM",
        valueCode: "MULTIPHASIC",
        qualifier: "Artéria femoral comum direita",
      },
      {
        code: "USG_ARTERIAL_WAVEFORM",
        valueCode: "MONOPHASIC_LOW_RESISTANCE",
        qualifier: "Artéria tibial posterior esquerda",
      },
    ]);
  });

  it("computes the velocity ratio of each stenosis from its own velocities and projects them per stenosis", () => {
    const values = reportWith(
      [
        ["stenosis_psv", 1, 300],
        ["prestenotic_psv", 1, 100],
        ["stenosis_psv", 2, 150],
        ["prestenotic_psv", 2, 120],
      ],
      2,
    );
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);

    expect(
      computeFormulas(DEFINITION, values).map(({ formula, item, result }) => [
        formula.id,
        item,
        result.status === "OK" ? result.value : result.status,
      ]),
    ).toEqual([
      ["stenosis_velocity_ratio", 1, 3],
      ["stenosis_velocity_ratio", 2, 1.25],
    ]);
    expect(
      reportObservations(DEFINITION, values).map((observation) => observation.qualifier),
    ).toEqual([
      "Estenose 1",
      "Estenose 1 — Segmento pré-estenótico",
      "Estenose 2",
      "Estenose 2 — Segmento pré-estenótico",
    ]);
  });

  it("lets the doctor grade each stenosis", () => {
    const values = {
      ...reportWith([["stenosis_psv", 1, 300]], 1),
      classifications: [
        { classificationId: "stenosis_grade", item: 1, answers: {}, category: "50-99" },
      ],
    };
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);
  });
});
