import { describe, expect, it } from "vitest";
import { ultrasoundExamDefinition } from "../exam-catalog";
import { computeFormulas, reportObservations, ultrasoundReportText } from "../report-evaluation";
import { newUltrasoundReportValues, ultrasoundReportValuesSchema } from "../report-payload";
import type { UltrasoundReportValues } from "../report-payload";
import { DOPPLER_CAROTID_VERTEBRAL_V1 } from "./doppler-carotid-vertebral-v1";

const DEFINITION = DOPPLER_CAROTID_VERTEBRAL_V1;

function reportWith(measurements: Record<string, number>): UltrasoundReportValues {
  return {
    ...newUltrasoundReportValues(DEFINITION),
    measurements: Object.entries(measurements).map(([measurementId, value]) => ({ measurementId, item: null, value })),
  };
}

function formulaValues(values: UltrasoundReportValues): Record<string, number | string> {
  return Object.fromEntries(
    computeFormulas(DEFINITION, values).map(({ formula, result }) => [
      formula.id,
      result.status === "OK" ? result.value : result.status,
    ]),
  );
}

describe("Doppler de carótidas e vertebrais v1", () => {
  it("is in the catalogue for any sex", () => {
    expect(ultrasoundExamDefinition("doppler_carotid_vertebral", 1)?.namePt).toBe(
      "Doppler Colorido de Carótidas e Vertebrais",
    );
    expect(DEFINITION.applicableSex).toBeNull();
  });

  it("computes the resistive indices and the ICA/CCA ratio of each side from the typed velocities", () => {
    const values = reportWith({
      right_cca_psv: 80,
      right_cca_edv: 20,
      right_ica_psv: 160,
      right_ica_edv: 40,
      left_cca_psv: 90,
      left_cca_edv: 18,
      left_ica_psv: 300,
      left_ica_edv: 120,
      right_vertebral_psv: 50,
      right_vertebral_edv: 15,
    });
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);

    expect(formulaValues(values)).toEqual({
      right_cca_ri: 0.75,
      right_ica_ri: 0.75,
      right_ica_cca_ratio: 2,
      left_cca_ri: 0.8,
      left_ica_ri: 0.6,
      left_ica_cca_ratio: 3.33,
      right_vertebral_ri: 0.7,
      left_vertebral_ri: "MISSING_INPUT",
    });
  });

  it("prints the dimensionless indices and ratios without a unit", () => {
    const text = ultrasoundReportText(DEFINITION, reportWith({ right_cca_psv: 80, right_cca_edv: 20, right_ica_psv: 160 }));
    expect(text.findings).toContain("Índice de resistência da ACC direita (calculado): 0,75");
    expect(text.findings).toContain("Razão VPS ACI/ACC direita (calculado): 2");
  });

  it("does not divide by a zero systolic velocity (occluded vessel)", () => {
    const values = reportWith({ right_cca_psv: 0, right_cca_edv: 0 });
    expect(formulaValues(values)["right_cca_ri"]).toBe("DIVISION_BY_ZERO");
  });

  it("projects each vessel and side as its own observation", () => {
    const values = reportWith({ right_ica_psv: 160, left_ica_psv: 300, right_cca_psv: 80, left_imt: 0.8 });
    expect(reportObservations(DEFINITION, values)).toEqual([
      { code: "USG_ICA_PSV", value: 160, qualifier: "Direita" },
      { code: "USG_ICA_PSV", value: 300, qualifier: "Esquerda" },
      { code: "USG_CCA_PSV", value: 80, qualifier: "Direita" },
      { code: "USG_CAROTID_IMT", value: 0.8, qualifier: "Esquerda" },
    ]);
  });

  it("offers the SRU stenosis grades per side as an editable categorical classification", () => {
    for (const side of ["right", "left"]) {
      const classification = DEFINITION.classifications.find((candidate) => candidate.id === `${side}_ica_stenosis`);
      expect(classification?.kind).toBe("categorical");
      expect(classification?.categories.map((category) => category.code)).toEqual([
        "NORMAL",
        "LT50",
        "50-69",
        "GE70",
        "NEAR_OCCLUSION",
        "OCCLUSION",
      ]);
    }
    const chosen = {
      ...reportWith({ right_ica_psv: 300 }),
      classifications: [{ classificationId: "right_ica_stenosis", item: null, answers: {}, category: "GE70" }],
    };
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(chosen).success).toBe(true);
  });
});
