import { describe, expect, it } from "vitest";
import { proposeCategory } from "../classification";
import type { PointsClassification } from "../classification";
import { currentUltrasoundExamDefinitions, ultrasoundExamDefinition } from "../exam-catalog";
import type { UltrasoundExamDefinition } from "../exam-definition";
import { reportObservations, ultrasoundReportText } from "../report-evaluation";
import { reportIssues } from "../report-payload";
import type { UltrasoundReportValues } from "../report-payload";

function shipped(key: string): UltrasoundExamDefinition {
  const definition = currentUltrasoundExamDefinitions().find((candidate) => candidate.key === key);
  if (definition === undefined) throw new Error(`catalogue ships ${key}`);
  return definition;
}

function tirads(): PointsClassification {
  const classification = shipped("thyroid").classifications.find(
    (candidate) => candidate.id === "right_nodule_tirads",
  );
  if (classification?.kind !== "points") throw new Error("thyroid ships a points TI-RADS");
  return classification;
}

function nodule(
  composition: string,
  echogenicity: string,
  shape: string,
  margin: string,
  foci: readonly string[] = ["NONE_COMET_TAIL"],
): Record<string, string[]> {
  return {
    composition: [composition],
    echogenicity: [echogenicity],
    shape: [shape],
    margin: [margin],
    echogenic_foci: [...foci],
  };
}

describe("ACR TI-RADS 2017 (Tessler et al., JACR 2017) as shipped in the thyroid exam", () => {
  it.each([
    [
      "cystic, anechoic",
      nodule("CYSTIC", "ANECHOIC", "WIDER", "SMOOTH", ["NONE_COMET_TAIL"]),
      0,
      "TR1",
    ],
    // ACR chart footnote: spongiform — "do not add further points for other categories".
    [
      "spongiform, isoechoic (no further points)",
      nodule("SPONGIFORM", "HYPER_ISO", "WIDER", "SMOOTH"),
      0,
      "TR1",
    ],
    [
      "spongiform with punctate foci (no further points)",
      nodule("SPONGIFORM", "HYPO", "TALLER", "SMOOTH", ["PUNCTATE"]),
      0,
      "TR1",
    ],
    ["spongiform, other descriptors unanswered", { composition: ["SPONGIFORM"] }, 0, "TR1"],
    [
      "mixed cystic and solid, isoechoic",
      nodule("MIXED", "HYPER_ISO", "WIDER", "SMOOTH"),
      2,
      "TR2",
    ],
    ["solid, isoechoic", nodule("SOLID", "HYPER_ISO", "WIDER", "ILL_DEFINED"), 3, "TR3"],
    ["solid, hypoechoic", nodule("SOLID", "HYPO", "WIDER", "SMOOTH"), 4, "TR4"],
    [
      "composition and echogenicity obscured by calcification, macrocalcifications",
      nodule("INDETERMINATE", "INDETERMINATE", "WIDER", "INDETERMINATE", ["MACRO"]),
      4,
      "TR4",
    ],
    [
      "solid, hypoechoic, lobulated",
      nodule("SOLID", "HYPO", "WIDER", "LOBULATED_IRREGULAR"),
      6,
      "TR4",
    ],
    ["solid, hypoechoic, taller-than-wide", nodule("SOLID", "HYPO", "TALLER", "SMOOTH"), 7, "TR5"],
    [
      "solid, very hypoechoic, punctate foci",
      nodule("SOLID", "VERY_HYPO", "WIDER", "SMOOTH", ["PUNCTATE"]),
      8,
      "TR5",
    ],
    [
      "solid, hypoechoic, extrathyroidal, peripheral and punctate foci (foci add up)",
      nodule("SOLID", "HYPO", "WIDER", "EXTRATHYROIDAL", ["PERIPHERAL", "PUNCTATE"]),
      12,
      "TR5",
    ],
  ])("%s", (_name, answers, points, category) => {
    expect(proposeCategory(tirads(), answers)).toMatchObject({
      status: "OK",
      points,
      category: { code: category },
    });
  });

  it("proposes no category while the echogenic foci are unanswered (review N21)", () => {
    // 4 points would read TR4, but punctate foci would make it TR5 and lower the FNA cut-off.
    expect(proposeCategory(tirads(), nodule("SOLID", "HYPO", "WIDER", "SMOOTH", []))).toEqual({
      status: "INCOMPLETE",
      missingDescriptorIds: ["echogenic_foci"],
    });
  });

  it("gives each level the ACR FNA and follow-up size thresholds", () => {
    const recommendations = Object.fromEntries(
      tirads().categories.map((category) => [category.code, category.recommendationPt]),
    );
    expect(recommendations).toEqual({
      TR1: "Sem indicação de PAAF.",
      TR2: "Sem indicação de PAAF.",
      TR3: "PAAF se ≥ 2,5 cm. Seguimento ultrassonográfico se ≥ 1,5 cm, em 1, 3 e 5 anos.",
      TR4: "PAAF se ≥ 1,5 cm. Seguimento ultrassonográfico se ≥ 1,0 cm, em 1, 2, 3 e 5 anos.",
      TR5: "PAAF se ≥ 1,0 cm. Seguimento ultrassonográfico se ≥ 0,5 cm, anual por até 5 anos.",
    });
  });

  it("scores every nodule location with the same TI-RADS", () => {
    const thyroid = shipped("thyroid");
    expect(
      thyroid.classifications.map((classification) => [classification.id, classification.groupId]),
    ).toEqual([
      ["right_nodule_tirads", "right_nodule"],
      ["left_nodule_tirads", "left_nodule"],
      ["isthmus_nodule_tirads", "isthmus_nodule"],
    ]);
  });
});

describe("closed BI-RADS and O-RADS US lists", () => {
  it("ships the BI-RADS v2025 assessment categories per breast lesion and for the whole exam", () => {
    const breast = shipped("breast");
    for (const classification of breast.classifications) {
      expect(classification.kind).toBe("categorical");
      expect(classification.categories.map((category) => category.code)).toEqual([
        "0",
        "0-PRIOR",
        "1",
        "2",
        "3",
        "4",
        "4A",
        "4B",
        "4C",
        "5",
        "6",
      ]);
    }
    expect(breast.classifications.map((classification) => classification.groupId)).toEqual([
      "right_lesion",
      "left_lesion",
      null,
    ]);
  });

  it("ships the O-RADS US v2022 scores per adnexal lesion, only for female patients", () => {
    const adnexa = shipped("adnexa");
    expect(adnexa.applicableSex).toBe("FEMALE");
    for (const classification of adnexa.classifications) {
      expect(classification.kind).toBe("categorical");
      expect(classification.categories.map((category) => category.code)).toEqual([
        "0",
        "1",
        "2",
        "3",
        "4",
        "5",
      ]);
    }
  });
});

describe("several lesions in one report are classified one by one and projected with their qualifier", () => {
  it.each([
    [
      "thyroid",
      { right_nodule: 2, left_nodule: 1, isthmus_nodule: 0 },
      [
        { measurementId: "right_nodule_length", item: 1, value: 1.8 },
        { measurementId: "right_nodule_length", item: 2, value: 0.6 },
        { measurementId: "left_nodule_length", item: 1, value: 1.1 },
      ],
      [
        {
          classificationId: "right_nodule_tirads",
          item: 1,
          answers: nodule("SOLID", "HYPO", "WIDER", "SMOOTH"),
          category: "TR4",
        },
        {
          classificationId: "right_nodule_tirads",
          item: 2,
          answers: nodule("CYSTIC", "ANECHOIC", "WIDER", "SMOOTH"),
          category: "TR1",
        },
        {
          classificationId: "left_nodule_tirads",
          item: 1,
          answers: nodule("SOLID", "HYPO", "TALLER", "SMOOTH"),
          category: "TR5",
        },
      ],
      [
        { code: "USG_THYROID_NODULE_LENGTH", value: 1.8, qualifier: "Nódulo do lobo direito 1" },
        { code: "USG_THYROID_NODULE_LENGTH", value: 0.6, qualifier: "Nódulo do lobo direito 2" },
        { code: "USG_THYROID_NODULE_LENGTH", value: 1.1, qualifier: "Nódulo do lobo esquerdo 1" },
      ],
      [
        "Nódulo do lobo direito 1 — ACR TI-RADS: TR4 — Moderadamente suspeito",
        "Nódulo do lobo direito 2 — ACR TI-RADS: TR1 — Benigno",
        "Nódulo do lobo esquerdo 1 — ACR TI-RADS: TR5 — Altamente suspeito",
      ],
    ],
    [
      "breast",
      { right_lesion: 1, left_lesion: 1 },
      [
        { measurementId: "right_lesion_width", item: 1, value: 0.9 },
        { measurementId: "left_lesion_width", item: 1, value: 1.4 },
      ],
      [
        { classificationId: "right_lesion_birads", item: 1, answers: {}, category: "3" },
        { classificationId: "left_lesion_birads", item: 1, answers: {}, category: "4B" },
        { classificationId: "final_birads", item: null, answers: {}, category: "4B" },
      ],
      [
        { code: "USG_BREAST_LESION_WIDTH", value: 0.9, qualifier: "Lesão da mama direita 1" },
        { code: "USG_BREAST_LESION_WIDTH", value: 1.4, qualifier: "Lesão da mama esquerda 1" },
      ],
      [
        "Lesão da mama direita 1 — BI-RADS: BI-RADS 3 — Provavelmente benigno",
        "Lesão da mama esquerda 1 — BI-RADS: BI-RADS 4B — Suspeita moderada",
        "BI-RADS — avaliação final do exame: BI-RADS 4B — Suspeita moderada",
      ],
    ],
    [
      "adnexa",
      { right_lesion: 2, left_lesion: 0 },
      [
        { measurementId: "right_lesion_length", item: 1, value: 4.2 },
        { measurementId: "right_lesion_length", item: 2, value: 2.5 },
      ],
      [
        { classificationId: "right_lesion_orads", item: 1, answers: {}, category: "4" },
        { classificationId: "right_lesion_orads", item: 2, answers: {}, category: "2" },
      ],
      [
        { code: "USG_ADNEXAL_LESION_LENGTH", value: 4.2, qualifier: "Lesão anexial direita 1" },
        { code: "USG_ADNEXAL_LESION_LENGTH", value: 2.5, qualifier: "Lesão anexial direita 2" },
      ],
      [
        "Lesão anexial direita 1 — O-RADS US: O-RADS 4 — Risco intermediário",
        "Lesão anexial direita 2 — O-RADS US: O-RADS 2 — Quase certamente benigno",
      ],
    ],
  ])("%s", (key, groupItems, measurements, classifications, projected, printed) => {
    const definition = shipped(key);
    const values: UltrasoundReportValues = {
      examTemplateKey: definition.key,
      examTemplateVersion: definition.version,
      clinicalIndication: null,
      equipment: null,
      findingsByRegion: Object.fromEntries(
        definition.regions.map((region) => [region.id, region.normalPhrasePt]),
      ),
      groupItems,
      measurements,
      classifications,
      impression: definition.normalImpressionPt,
    };

    expect(reportIssues(definition, values)).toEqual([]);
    expect(reportObservations(definition, values)).toEqual(projected);
    const findings = ultrasoundReportText(definition, values).findings;
    for (const line of printed) {
      expect(findings.some((finding) => finding.startsWith(line))).toBe(true);
    }
  });

  it("refuses a BI-RADS category outside the closed list", () => {
    const breast = ultrasoundExamDefinition("breast", 1);
    if (breast === undefined) throw new Error("catalogue ships breast v1");
    const values: UltrasoundReportValues = {
      examTemplateKey: "breast",
      examTemplateVersion: 1,
      clinicalIndication: null,
      equipment: null,
      findingsByRegion: {},
      groupItems: { right_lesion: 1, left_lesion: 0 },
      measurements: [],
      classifications: [
        { classificationId: "right_lesion_birads", item: 1, answers: {}, category: "7" },
      ],
      impression: null,
    };
    expect(reportIssues(breast, values).map((issue) => issue.message)).toEqual([
      "Categoria inexistente nesta classificação.",
    ]);
  });
});
