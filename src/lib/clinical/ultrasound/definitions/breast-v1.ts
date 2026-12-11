import type { UltrasoundExamDefinition } from "../exam-definition";
import { acrBiradsClassification } from "./acr-birads";
import { lesionDimensions } from "./lesion-dimensions";

/**
 * Ultrassonografia das Mamas, v1 (ticket 16): each breast and the axillae, the lesions of each
 * breast with three dimensions and their BI-RADS category, and the exam's final BI-RADS assessment.
 * Pending clinical validation (Dra. Adalfa): phrases, ranges and the BI-RADS transcription.
 */

const SIDES = [
  {
    id: "right_lesion",
    itemLabelPt: "Lesão da mama direita",
    locationPt: "Mama direita",
    regionId: "right_breast",
  },
  {
    id: "left_lesion",
    itemLabelPt: "Lesão da mama esquerda",
    locationPt: "Mama esquerda",
    regionId: "left_breast",
  },
] as const;

const BREAST_ALTERNATIVES = [
  "Nódulo descrito abaixo.",
  "Cisto simples descrito abaixo.",
  "Ectasia ductal retroareolar, sem conteúdo ecogênico.",
  "Parênquima com padrão fibroglandular heterogêneo.",
];

export const BREAST_V1: UltrasoundExamDefinition = {
  key: "breast",
  version: 1,
  namePt: "Ultrassonografia das Mamas",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico das mamas sem alterações significativas. BI-RADS 1.",
  regions: [
    {
      id: "right_breast",
      labelPt: "Mama Direita",
      normalPhrasePt:
        "Pele e subcutâneo preservados. Parênquima fibroglandular sem nódulos, cistos ou distorções arquiteturais.",
      alternativePhrasesPt: BREAST_ALTERNATIVES,
    },
    {
      id: "left_breast",
      labelPt: "Mama Esquerda",
      normalPhrasePt:
        "Pele e subcutâneo preservados. Parênquima fibroglandular sem nódulos, cistos ou distorções arquiteturais.",
      alternativePhrasesPt: BREAST_ALTERNATIVES,
    },
    {
      id: "axillae",
      labelPt: "Regiões Axilares",
      normalPhrasePt: "Linfonodos axilares de aspecto habitual, com hilo ecogênico preservado.",
      alternativePhrasesPt: ["Linfonodo axilar com espessamento cortical, descrito abaixo."],
    },
  ],
  groups: SIDES.map((side) => ({ id: side.id, itemLabelPt: side.itemLabelPt, maxItems: 10 })),
  measurements: SIDES.flatMap((side) =>
    lesionDimensions({
      prefix: side.id,
      codePrefix: "USG_BREAST_LESION",
      codeDisplayPt: "Lesão mamária",
      locationPt: side.locationPt,
      regionId: side.regionId,
      groupId: side.id,
      maxPlausibleCm: 20,
    }),
  ),
  formulas: [],
  calculators: [],
  classifications: [
    ...SIDES.map((side) => acrBiradsClassification(`${side.id}_birads`, "BI-RADS", side.id)),
    acrBiradsClassification("final_birads", "BI-RADS — avaliação final do exame", null),
  ],
};
