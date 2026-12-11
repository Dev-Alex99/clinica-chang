import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  PROSTATE_MEASUREMENTS,
  PROSTATE_VOLUME_FORMULA,
  SEMINAL_VESICLES_REGION,
} from "./prostate-abdominal-v1";

/**
 * Ultrassonografia de Próstata Transretal, v1 (ticket 15): prostate by zones, seminal vesicles and
 * the prostate volume (ellipsoid, L × W × D × 0.523), measured with the same codes as the
 * abdominal exam so both feed one series.
 *
 * Sources: AIUM Practice Parameter for the Performance of an Ultrasound Examination of the
 * Prostate (and Surrounding Structures); EAU Guidelines on Management of Non-neurogenic Male LUTS;
 * Rumack & Levine, Diagnostic Ultrasound, 5th ed. PENDING CLINICAL VALIDATION (Dra. Adalfa).
 */

export const PROSTATE_TRANSRECTAL_V1: UltrasoundExamDefinition = {
  key: "prostate_transrectal",
  version: 1,
  namePt: "Ultrassonografia de Próstata Transretal",
  applicableSex: "MALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Próstata de dimensões normais. Exame ultrassonográfico transretal dentro dos limites da normalidade.",
  regions: [
    {
      id: "prostate",
      labelPt: "Próstata",
      normalPhrasePt: "Próstata de dimensões normais, contornos regulares e cápsula íntegra.",
      alternativePhrasesPt: [
        "Próstata aumentada de volume (acima de 30 mL), compatível com hiperplasia prostática.",
        "Calcificações parenquimatosas esparsas.",
      ],
    },
    {
      id: "transition_zone",
      labelPt: "Zona de Transição",
      normalPhrasePt: "Zona de transição de dimensões e ecotextura habituais.",
      alternativePhrasesPt: ["Zona de transição aumentada, com nódulos de hiperplasia."],
    },
    {
      id: "peripheral_zone",
      labelPt: "Zona Periférica",
      normalPhrasePt: "Zona periférica de ecotextura homogênea, sem nódulos.",
      alternativePhrasesPt: [
        "Nódulo hipoecogênico na zona periférica, a ser correlacionado com PSA e ressonância magnética.",
      ],
    },
    SEMINAL_VESICLES_REGION,
  ],
  groups: [],
  measurements: [...PROSTATE_MEASUREMENTS],
  formulas: [PROSTATE_VOLUME_FORMULA],
  calculators: [],
  classifications: [],
};
