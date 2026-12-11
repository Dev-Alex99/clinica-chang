import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  CHORIONICITY_CLASSIFICATION,
  FETUS_GROUP,
  LMP_CITATION,
  LMP_DATE_FIELDS,
  fetalMeasurement,
} from "./obstetric-measurements";

/**
 * Ultrassonografia Obstétrica de 1º Trimestre, v1 (ticket 17): gestational sac, crown-rump length
 * with Robinson's GA, nuchal translucency and heart rate, per embryo/fetus; chorionicity of twins.
 * Pending clinical validation (Dra. Adalfa): phrases, ranges (TN) and categories.
 */
export const OBSTETRIC_FIRST_TRIMESTER_V1: UltrasoundExamDefinition = {
  key: "obstetric_first_trimester",
  version: 1,
  namePt: "Ultrassonografia Obstétrica de 1º Trimestre",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Gestação tópica única, embrião vivo, com biometria compatível com a idade gestacional.",
  regions: [
    {
      id: "uterus",
      labelPt: "Útero",
      normalPhrasePt: "Útero gravídico, de contornos regulares, miométrio de ecotextura homogênea.",
      alternativePhrasesPt: ["Nódulo miomatoso intramural.", "Útero retrovertido."],
    },
    {
      id: "gestational_sac",
      labelPt: "Saco gestacional",
      normalPhrasePt:
        "Saco gestacional tópico, de implantação corporal, contornos regulares, com vesícula vitelínica de aspecto habitual.",
      alternativePhrasesPt: [
        "Área de descolamento ovular (hematoma subcoriônico).",
        "Vesícula vitelínica não caracterizada.",
        "Vesícula vitelínica de dimensões aumentadas.",
        "Saco gestacional de implantação baixa.",
      ],
    },
    {
      id: "embryo",
      labelPt: "Embrião / Feto",
      normalPhrasePt:
        "Embrião único, com batimentos cardíacos presentes e rítmicos e movimentos presentes.",
      alternativePhrasesPt: [
        "Gestação gemelar.",
        "Batimentos cardíacos embrionários não caracterizados.",
        "Embrião não caracterizado no saco gestacional.",
      ],
    },
    {
      id: "nuchal_translucency",
      labelPt: "Translucência nucal e marcadores",
      normalPhrasePt:
        "Translucência nucal de espessura normal para o comprimento cabeça-nádega. Osso nasal presente. Ducto venoso com onda A positiva.",
      alternativePhrasesPt: [
        "Translucência nucal aumentada para o comprimento cabeça-nádega.",
        "Osso nasal não caracterizado.",
        "Ducto venoso com onda A ausente ou reversa.",
        "Regurgitação tricúspide.",
      ],
    },
    {
      id: "adnexa",
      labelPt: "Anexos",
      normalPhrasePt: "Ovários de aspecto habitual. Ausência de líquido livre na pelve.",
      alternativePhrasesPt: [
        "Corpo lúteo cístico.",
        "Pequena quantidade de líquido livre na pelve.",
      ],
    },
  ],
  groups: [FETUS_GROUP],
  measurements: [
    fetalMeasurement("gestational_sac", "gestational_sac"),
    fetalMeasurement("crl", "embryo"),
    fetalMeasurement("fhr", "embryo"),
    fetalMeasurement("nt", "nuchal_translucency"),
  ],
  formulas: [],
  dateFields: LMP_DATE_FIELDS,
  calculators: [
    LMP_CITATION,
    { calculatorId: "robinson_crl", inputs: { crownRumpLengthMm: "crl" }, groupId: FETUS_GROUP.id },
  ],
  classifications: [CHORIONICITY_CLASSIFICATION],
};
