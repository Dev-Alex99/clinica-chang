import type {
  UltrasoundExamDefinition,
  UltrasoundMeasurement,
  UltrasoundRegion,
} from "../exam-definition";
import { BLADDER, PROSTATE, ellipsoidDimensions, volumeFormula } from "./general-exam-measurements";
import { BLADDER_REGION } from "./urinary-tract-v1";

/**
 * Ultrassonografia de Próstata (via abdominal), v1 (ticket 15): bladder, prostate with its volume
 * (ellipsoid, L × W × D × 0.523; 1 mL ≈ 1 g) and the post-void residual. The transrectal exam
 * reuses the prostate measurements and volume.
 *
 * Sources: AIUM Practice Parameter for the Performance of an Ultrasound Examination of the
 * Prostate (and Surrounding Structures); EAU Guidelines on Management of Non-neurogenic Male LUTS
 * (prostate volume and post-void residual); Rumack & Levine, Diagnostic Ultrasound, 5th ed.
 * (adult prostate usually ≤ 20–30 mL). PENDING CLINICAL VALIDATION (Dra. Adalfa): phrases,
 * ranges and the cut-offs quoted in the phrases (prostate volume, post-void residual).
 */

export const PROSTATE_MEASUREMENTS: readonly UltrasoundMeasurement[] = ellipsoidDimensions(
  PROSTATE,
  {
    idPrefix: "prostate",
    labelPt: "Próstata",
    qualifierPt: null,
    regionId: "prostate",
    groupId: null,
  },
);

export const PROSTATE_VOLUME_FORMULA = volumeFormula(
  "prostate_volume",
  "Volume prostático",
  "prostate",
);

export const SEMINAL_VESICLES_REGION: UltrasoundRegion = {
  id: "seminal_vesicles",
  labelPt: "Vesículas Seminais",
  normalPhrasePt: "Vesículas seminais simétricas, de dimensões e ecotextura normais.",
  alternativePhrasesPt: [
    "Vesículas seminais assimétricas.",
    "Dilatação cística da vesícula seminal.",
  ],
};

export const PROSTATE_ABDOMINAL_V1: UltrasoundExamDefinition = {
  key: "prostate_abdominal",
  version: 1,
  namePt: "Ultrassonografia de Próstata (via abdominal)",
  applicableSex: "MALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Próstata de dimensões normais. Exame ultrassonográfico dentro dos limites da normalidade.",
  regions: [
    BLADDER_REGION,
    {
      id: "prostate",
      labelPt: "Próstata",
      normalPhrasePt: "Próstata de dimensões normais, contornos regulares e ecotextura homogênea.",
      alternativePhrasesPt: [
        "Próstata aumentada de volume (acima de 30 mL), de contornos regulares, com ecotextura heterogênea, compatível com hiperplasia prostática.",
        "Lobo mediano proeminente, com projeção na base vesical.",
        "Calcificações parenquimatosas esparsas.",
      ],
    },
    SEMINAL_VESICLES_REGION,
    {
      id: "post_void",
      labelPt: "Resíduo Pós-miccional",
      normalPhrasePt: "Resíduo pós-miccional desprezível.",
      alternativePhrasesPt: [
        "Resíduo pós-miccional significativo (acima de 50 mL).",
        "Paciente não conseguiu urinar; resíduo pós-miccional não avaliado.",
      ],
    },
  ],
  groups: [],
  measurements: [
    ...PROSTATE_MEASUREMENTS,
    ...ellipsoidDimensions(BLADDER, {
      idPrefix: "post_void_bladder",
      labelPt: "Bexiga pós-miccional",
      qualifierPt: "Pós-miccional",
      regionId: "post_void",
      groupId: null,
    }),
  ],
  formulas: [
    PROSTATE_VOLUME_FORMULA,
    volumeFormula("post_void_residual", "Resíduo pós-miccional", "post_void_bladder"),
  ],
  calculators: [],
  classifications: [],
};
