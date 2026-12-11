import type { UltrasoundExamDefinition, UltrasoundRegion } from "../exam-definition";
import {
  commonBileDuctDiameter,
  gallbladderWallThickness,
  liverLength,
  portalVeinDiameter,
  spleenLength,
} from "./general-exam-measurements";

/**
 * Ultrassonografia de Abdome Superior, v1 (ticket 15): liver, gallbladder and bile ducts, pancreas
 * and spleen. Abdome Total v2 reuses these regions.
 *
 * Sources: ACR–AIUM–SPR–SRU Practice Parameter for the Performance of an Ultrasound Examination
 * of the Abdomen and/or Retroperitoneum (organs and measurements to document); Rumack & Levine,
 * Diagnostic Ultrasound, 5th ed. (usual normal values: common bile duct ≤ 6 mm, gallbladder wall
 * ≤ 3 mm, portal vein ≤ 13 mm, spleen ≤ 12–13 cm). PENDING CLINICAL VALIDATION (Dra. Adalfa):
 * normal phrases, alternatives, plausible ranges and the cut-offs quoted in the phrases.
 */

export const UPPER_ABDOMEN_REGIONS: readonly UltrasoundRegion[] = [
  {
    id: "liver",
    labelPt: "Fígado",
    normalPhrasePt:
      "Fígado de dimensões normais, contornos regulares e bordas finas, ecotextura homogênea e ecogenicidade preservada, sem lesões focais. Veia porta de calibre normal.",
    alternativePhrasesPt: [
      "Aumento difuso da ecogenicidade do parênquima, com atenuação posterior leve, compatível com esteatose hepática grau I.",
      "Aumento difuso da ecogenicidade do parênquima, com atenuação posterior moderada e menor definição dos vasos, compatível com esteatose hepática grau II.",
      "Hepatomegalia, com ecotextura homogênea.",
      "Contornos irregulares/nodulares e ecotextura grosseira, sugestivos de hepatopatia crônica.",
      "Imagem nodular anecogênica, de paredes finas e reforço acústico posterior, compatível com cisto simples.",
      "Imagem nodular hiperecogênica, homogênea e bem delimitada, sugestiva de hemangioma.",
    ],
  },
  {
    id: "biliary",
    labelPt: "Vesícula e Vias Biliares",
    normalPhrasePt:
      "Vesícula biliar normodistendida, de paredes finas e regulares e conteúdo anecogênico, sem cálculos. Vias biliares intra e extra-hepáticas de calibre normal.",
    alternativePhrasesPt: [
      "Imagens hiperecogênicas móveis com sombra acústica posterior, compatíveis com colelitíase.",
      "Imagem hiperecogênica fixa à parede, sem sombra acústica posterior, compatível com pólipo de vesícula biliar.",
      "Conteúdo ecogênico em camada pendente, compatível com barro biliar.",
      "Espessamento difuso da parede vesicular (> 3 mm).",
      "Dilatação das vias biliares intra e extra-hepáticas.",
      "Vesícula biliar não caracterizada (status pós-colecistectomia).",
    ],
  },
  {
    id: "pancreas",
    labelPt: "Pâncreas",
    normalPhrasePt:
      "Pâncreas de dimensões, contornos e ecotextura normais. Ducto pancreático principal não dilatado.",
    alternativePhrasesPt: [
      "Pâncreas parcialmente caracterizado devido à interposição gasosa.",
      "Pâncreas não caracterizado devido à interposição gasosa.",
      "Aumento difuso da ecogenicidade pancreática (lipossubstituição).",
    ],
  },
  {
    id: "spleen",
    labelPt: "Baço",
    normalPhrasePt: "Baço de dimensões normais, contornos regulares e ecotextura homogênea.",
    alternativePhrasesPt: [
      "Esplenomegalia, com ecotextura homogênea.",
      "Baço acessório junto ao hilo esplênico.",
    ],
  },
];

export const ABDOMEN_UPPER_V1: UltrasoundExamDefinition = {
  key: "abdomen_upper",
  version: 1,
  namePt: "Ultrassonografia de Abdome Superior",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Exame ultrassonográfico do abdome superior dentro dos limites da normalidade.",
  regions: [...UPPER_ABDOMEN_REGIONS],
  groups: [],
  measurements: [
    liverLength("liver"),
    portalVeinDiameter("liver"),
    gallbladderWallThickness("biliary"),
    commonBileDuctDiameter("biliary"),
    spleenLength("spleen"),
  ],
  formulas: [],
  calculators: [],
  classifications: [],
};
