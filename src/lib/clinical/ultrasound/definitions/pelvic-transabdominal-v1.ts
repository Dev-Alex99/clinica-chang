import type {
  UltrasoundExamDefinition,
  UltrasoundMeasurement,
  UltrasoundRegion,
} from "../exam-definition";
import {
  OVARY,
  UTERUS,
  ellipsoidDimensions,
  endometriumThickness,
  sideMasculinePt,
  volumeFormula,
} from "./general-exam-measurements";
import type { Side } from "./general-exam-measurements";
import { BLADDER_REGION } from "./urinary-tract-v1";

/**
 * Ultrassonografia Pélvica (via abdominal), v1 (ticket 15): uterus, endometrium and ovaries, with
 * the uterine and ovarian volumes (ellipsoid, L × W × D × 0.523). The transvaginal exam reuses the
 * regions, measurements and formulas.
 *
 * Sources: AIUM–ACR–ACOG–SMFM–SRU Practice Parameter for the Performance of Ultrasound
 * Examinations of the Female Pelvis (structures and measurements to document); Rumack & Levine,
 * Diagnostic Ultrasound, 5th ed. (adult ovarian volume usually ≤ 10 mL in menacme; postmenopausal
 * endometrium ≤ 4–5 mm without bleeding). PENDING CLINICAL VALIDATION (Dra. Adalfa): phrases,
 * ranges and the cut-offs quoted in the phrases.
 */

export const UTERUS_REGION: UltrasoundRegion = {
  id: "uterus",
  labelPt: "Útero",
  normalPhrasePt:
    "Útero em anteversoflexão, de forma, dimensões e contornos normais, com miométrio de ecotextura homogênea.",
  alternativePhrasesPt: [
    "Útero em retroversoflexão.",
    "Nódulo miometrial hipoecogênico, bem delimitado, sugestivo de leiomioma.",
    "Miométrio de ecotextura difusamente heterogênea, com cistos subendometriais, sugestivo de adenomiose.",
    "Útero não caracterizado (status pós-histerectomia).",
  ],
};

export const ENDOMETRIUM_REGION: UltrasoundRegion = {
  id: "endometrium",
  labelPt: "Endométrio",
  normalPhrasePt:
    "Eco endometrial centrado, regular e de espessura compatível com a fase do ciclo menstrual.",
  alternativePhrasesPt: [
    "Endométrio de aspecto trilaminar (fase proliferativa).",
    "Endométrio homogêneo e hiperecogênico (fase secretora).",
    "Endométrio fino e regular, compatível com a pós-menopausa.",
    "Espessamento endometrial (acima de 4 mm na pós-menopausa).",
    "Imagem hiperecogênica intracavitária, sugestiva de pólipo endometrial.",
    "Dispositivo intrauterino normoposicionado na cavidade endometrial.",
  ],
};

function ovaryRegion(side: Side): UltrasoundRegion {
  return {
    id: `${side}_ovary`,
    labelPt: side === "right" ? "Ovário Direito" : "Ovário Esquerdo",
    normalPhrasePt:
      "Tópico, de dimensões normais e ecotextura habitual, com folículos de aspecto fisiológico.",
    alternativePhrasesPt: [
      "Imagem anecogênica, de paredes finas e regulares, compatível com cisto folicular.",
      "Imagem cística com conteúdo em vidro fosco (ecos finos homogêneos), sugestiva de endometrioma.",
      "Imagem cística com septos finos reticulares e paredes espessas, sugestiva de cisto hemorrágico.",
      "Ovário de volume aumentado, com múltiplos folículos periféricos.",
      "Não caracterizado.",
    ],
  };
}

export const OVARY_REGIONS: readonly UltrasoundRegion[] = [
  ovaryRegion("right"),
  ovaryRegion("left"),
];

export const ADNEXA_REGION: UltrasoundRegion = {
  id: "adnexa",
  labelPt: "Regiões Anexiais e Fundo de Saco",
  normalPhrasePt: "Regiões anexiais livres. Ausência de líquido livre no fundo de saco posterior.",
  alternativePhrasesPt: [
    "Pequena quantidade de líquido livre no fundo de saco posterior, de aspecto fisiológico.",
    "Moderada quantidade de líquido livre no fundo de saco posterior.",
  ],
};

function ovaryDimensions(side: Side): UltrasoundMeasurement[] {
  const labelPt = `Ovário ${sideMasculinePt(side)}`;
  return ellipsoidDimensions(OVARY, {
    idPrefix: `${side}_ovary`,
    labelPt,
    qualifierPt: labelPt,
    regionId: `${side}_ovary`,
    groupId: null,
  });
}

export const PELVIC_MEASUREMENTS: readonly UltrasoundMeasurement[] = [
  ...ellipsoidDimensions(UTERUS, {
    idPrefix: "uterus",
    labelPt: "Útero",
    qualifierPt: null,
    regionId: "uterus",
    groupId: null,
  }),
  endometriumThickness("endometrium"),
  ...ovaryDimensions("right"),
  ...ovaryDimensions("left"),
];

export const PELVIC_FORMULAS = [
  volumeFormula("uterus_volume", "Volume uterino", "uterus"),
  volumeFormula("right_ovary_volume", "Volume do ovário direito", "right_ovary"),
  volumeFormula("left_ovary_volume", "Volume do ovário esquerdo", "left_ovary"),
];

export const PELVIC_TRANSABDOMINAL_V1: UltrasoundExamDefinition = {
  key: "pelvic_transabdominal",
  version: 1,
  namePt: "Ultrassonografia Pélvica (via abdominal)",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Exame ultrassonográfico pélvico por via abdominal dentro dos limites da normalidade.",
  regions: [BLADDER_REGION, UTERUS_REGION, ENDOMETRIUM_REGION, ...OVARY_REGIONS, ADNEXA_REGION],
  groups: [],
  measurements: [...PELVIC_MEASUREMENTS],
  formulas: [...PELVIC_FORMULAS],
  calculators: [],
  classifications: [],
};
