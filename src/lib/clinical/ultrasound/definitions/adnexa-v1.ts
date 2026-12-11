import type { UltrasoundExamDefinition } from "../exam-definition";
import { acrOradsUsClassification } from "./acr-orads-us";
import { lesionDimensions } from "./lesion-dimensions";

/**
 * Ultrassonografia de Anexos / Ovários, v1 (ticket 16): each adnexa and the pouch of Douglas, and
 * the adnexal lesions of each side with three dimensions and their O-RADS US score (one per
 * lesion; management follows the highest). Ovarian dimensions and volume belong to the pelvic
 * exams. Pending clinical validation (Dra. Adalfa): phrases, ranges and the O-RADS transcription.
 */

const SIDES = [
  {
    id: "right_lesion",
    itemLabelPt: "Lesão anexial direita",
    locationPt: "Anexo direito",
    regionId: "right_adnexa",
  },
  {
    id: "left_lesion",
    itemLabelPt: "Lesão anexial esquerda",
    locationPt: "Anexo esquerdo",
    regionId: "left_adnexa",
  },
] as const;

const ADNEXA_ALTERNATIVES = [
  "Folículo dominante / corpo lúteo, de aspecto fisiológico.",
  "Cisto simples descrito abaixo.",
  "Lesão anexial descrita abaixo.",
  "Ovário não caracterizado.",
];

export const ADNEXA_V1: UltrasoundExamDefinition = {
  key: "adnexa",
  version: 1,
  namePt: "Ultrassonografia de Anexos / Ovários",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt: "Anexos sem alterações ultrassonográficas. O-RADS 1.",
  regions: [
    {
      id: "right_adnexa",
      labelPt: "Anexo Direito",
      normalPhrasePt:
        "Ovário direito de forma, dimensões e ecotextura habituais, com folículos de aspecto fisiológico.",
      alternativePhrasesPt: ADNEXA_ALTERNATIVES,
    },
    {
      id: "left_adnexa",
      labelPt: "Anexo Esquerdo",
      normalPhrasePt:
        "Ovário esquerdo de forma, dimensões e ecotextura habituais, com folículos de aspecto fisiológico.",
      alternativePhrasesPt: ADNEXA_ALTERNATIVES,
    },
    {
      id: "douglas",
      labelPt: "Fundo de Saco",
      normalPhrasePt: "Ausência de líquido livre no fundo de saco posterior.",
      alternativePhrasesPt: [
        "Pequena quantidade de líquido livre no fundo de saco posterior, de aspecto fisiológico.",
      ],
    },
  ],
  groups: SIDES.map((side) => ({ id: side.id, itemLabelPt: side.itemLabelPt, maxItems: 10 })),
  measurements: SIDES.flatMap((side) =>
    lesionDimensions({
      prefix: side.id,
      codePrefix: "USG_ADNEXAL_LESION",
      codeDisplayPt: "Lesão anexial",
      locationPt: side.locationPt,
      regionId: side.regionId,
      groupId: side.id,
      maxPlausibleCm: 40,
    }),
  ),
  formulas: [],
  calculators: [],
  classifications: SIDES.map((side) => acrOradsUsClassification(`${side.id}_orads`, side.id)),
};
