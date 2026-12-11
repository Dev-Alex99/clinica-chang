import type { UltrasoundExamDefinition, UltrasoundRegion } from "../exam-definition";
import {
  BLADDER,
  bladderWallThickness,
  ellipsoidDimensions,
  kidneyMeasurements,
  volumeFormula,
} from "./general-exam-measurements";

/**
 * Ultrassonografia de Rins e Vias Urinárias, v1 (ticket 15): kidneys, ureters and bladder, with
 * the bladder volume before voiding and the post-void residual (ellipsoid, L × W × D × 0.523).
 * Abdome Total v2 reuses the kidney and bladder regions.
 *
 * Sources: ACR–AIUM–SPR–SRU Practice Parameter for the Performance of an Ultrasound Examination
 * of the Abdomen and/or Retroperitoneum (kidneys and bladder); Rumack & Levine, Diagnostic
 * Ultrasound, 5th ed. (adult kidney length 10–12 cm, parenchyma ≥ 1.5 cm); EAU Guidelines on
 * Management of Non-neurogenic Male LUTS (post-void residual; no universal cut-off, > 50–100 mL
 * often regarded as significant). PENDING CLINICAL VALIDATION (Dra. Adalfa): phrases, ranges, the
 * ellipsoid factor for the bladder and the post-void residual cut-off quoted in the phrase.
 */

export const KIDNEYS_REGION: UltrasoundRegion = {
  id: "kidneys",
  labelPt: "Rins",
  normalPhrasePt:
    "Rins tópicos, de forma, dimensões e contornos normais, com boa diferenciação corticomedular e espessura parenquimatosa preservada. Ausência de dilatação pielocalicial ou de imagens sugestivas de litíase.",
  alternativePhrasesPt: [
    "Imagem hiperecogênica com sombra acústica posterior, compatível com nefrolitíase.",
    "Dilatação pielocalicial leve.",
    "Dilatação pielocalicial moderada, com afilamento parenquimatoso.",
    "Imagem anecogênica, de paredes finas e regulares, compatível com cisto renal simples (Bosniak I).",
    "Redução das dimensões e aumento da ecogenicidade do parênquima, sugestivos de nefropatia crônica.",
  ],
};

export const BLADDER_REGION: UltrasoundRegion = {
  id: "bladder",
  labelPt: "Bexiga",
  normalPhrasePt: "Bexiga com boa repleção, paredes finas e regulares e conteúdo anecogênico.",
  alternativePhrasesPt: [
    "Espessamento difuso e trabeculação da parede vesical.",
    "Imagem hiperecogênica móvel com sombra acústica posterior no interior da bexiga, compatível com cálculo vesical.",
    "Bexiga com repleção insuficiente para avaliação adequada.",
  ],
};

export const URINARY_TRACT_V1: UltrasoundExamDefinition = {
  key: "urinary_tract",
  version: 1,
  namePt: "Ultrassonografia de Rins e Vias Urinárias",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Exame ultrassonográfico dos rins e vias urinárias dentro dos limites da normalidade.",
  regions: [
    KIDNEYS_REGION,
    {
      id: "ureters",
      labelPt: "Ureteres",
      normalPhrasePt: "Ureteres não caracterizados, sem sinais de dilatação.",
      alternativePhrasesPt: [
        "Ureter dilatado em todo o seu trajeto.",
        "Jatos ureterais presentes bilateralmente ao estudo Doppler.",
      ],
    },
    BLADDER_REGION,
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
    ...kidneyMeasurements("right", "kidneys"),
    ...kidneyMeasurements("left", "kidneys"),
    bladderWallThickness("bladder"),
    ...ellipsoidDimensions(BLADDER, {
      idPrefix: "pre_void_bladder",
      labelPt: "Bexiga pré-miccional",
      qualifierPt: "Pré-miccional",
      regionId: "bladder",
      groupId: null,
    }),
    ...ellipsoidDimensions(BLADDER, {
      idPrefix: "post_void_bladder",
      labelPt: "Bexiga pós-miccional",
      qualifierPt: "Pós-miccional",
      regionId: "post_void",
      groupId: null,
    }),
  ],
  formulas: [
    volumeFormula("pre_void_bladder_volume", "Volume vesical pré-miccional", "pre_void_bladder"),
    volumeFormula("post_void_residual", "Resíduo pós-miccional", "post_void_bladder"),
  ],
  calculators: [],
  classifications: [],
};
