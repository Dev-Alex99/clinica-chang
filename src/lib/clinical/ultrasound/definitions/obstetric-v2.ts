import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  AFI_FORMULA,
  CHORIONICITY_CLASSIFICATION,
  FETUS_GROUP,
  HADLOCK_CITATIONS,
  LMP_CITATION,
  LMP_DATE_FIELDS,
  PLACENTAL_GRADE_CLASSIFICATION,
  PRESENTATION_CLASSIFICATION,
  afiQuadrant,
  fetalMeasurement,
} from "./obstetric-measurements";

/**
 * Ultrassonografia Obstétrica, v2: the 2nd/3rd trimester exam (ticket 17), revising the migrated
 * v1. Per fetus: biometry with Hadlock GA (each parameter and combined) and estimated weight,
 * heart rate, deepest pocket and presentation; for the pregnancy: placenta and its grade, the AFI
 * as the sum of four quadrants, and the chorionicity of twins.
 * Pending clinical validation (Dra. Adalfa): phrases, ranges and categories.
 */
export const OBSTETRIC_V2: UltrasoundExamDefinition = {
  key: "obstetric",
  version: 2,
  namePt: "Ultrassonografia Obstétrica",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Gestação tópica única, feto vivo, com biometria compatível com a idade gestacional e volume de líquido amniótico normal.",
  regions: [
    {
      id: "fetus_biometry",
      labelPt: "Feto / Biometria",
      normalPhrasePt:
        "Feto único, situação longitudinal, apresentação cefálica, dorso à esquerda. Batimentos cardíacos fetais presentes e rítmicos. Movimentos fetais presentes.",
      alternativePhrasesPt: [
        "Apresentação pélvica.",
        "Situação transversa, apresentação córmica.",
        "Gestação gemelar.",
        "Dorso à direita.",
        "Dorso anterior.",
        "Dorso posterior.",
        "Biometria fetal abaixo do esperado para a idade gestacional pela DUM.",
        "Biometria fetal acima do esperado para a idade gestacional pela DUM.",
      ],
    },
    {
      id: "placenta",
      labelPt: "Placenta",
      normalPhrasePt:
        "Placenta de inserção corporal anterior, ecotextura homogênea, espessura normal, distante do orifício interno do colo.",
      alternativePhrasesPt: [
        "Placenta de inserção corporal posterior.",
        "Placenta de inserção fúndica.",
        "Placenta de inserção baixa.",
        "Placenta prévia marginal.",
        "Placenta prévia centro-total.",
        "Placenta com áreas de calcificação.",
      ],
    },
    {
      id: "amniotic_fluid",
      labelPt: "Líquido Amniótico",
      normalPhrasePt: "Volume normal para a idade gestacional.",
      alternativePhrasesPt: [
        "Volume reduzido para a idade gestacional (oligoâmnio).",
        "Volume aumentado para a idade gestacional (polidrâmnio).",
      ],
    },
    {
      id: "umbilical_cord",
      labelPt: "Cordão umbilical",
      normalPhrasePt: "Cordão umbilical com três vasos, inserção placentária habitual.",
      alternativePhrasesPt: ["Artéria umbilical única.", "Circular de cordão cervical."],
    },
  ],
  groups: [FETUS_GROUP],
  measurements: [
    fetalMeasurement("bpd", "fetus_biometry"),
    fetalMeasurement("hc", "fetus_biometry"),
    fetalMeasurement("ac", "fetus_biometry"),
    fetalMeasurement("fl", "fetus_biometry"),
    fetalMeasurement("fhr", "fetus_biometry"),
    fetalMeasurement("dvp", "amniotic_fluid"),
    afiQuadrant(1, "amniotic_fluid"),
    afiQuadrant(2, "amniotic_fluid"),
    afiQuadrant(3, "amniotic_fluid"),
    afiQuadrant(4, "amniotic_fluid"),
  ],
  formulas: [AFI_FORMULA],
  dateFields: LMP_DATE_FIELDS,
  calculators: [LMP_CITATION, ...HADLOCK_CITATIONS],
  classifications: [
    PRESENTATION_CLASSIFICATION,
    PLACENTAL_GRADE_CLASSIFICATION,
    CHORIONICITY_CLASSIFICATION,
  ],
};
