import type { ObservationCodeAnswer, ObservationCodeSeed } from "./observation-codes";

/**
 * Gyneco-obstetric history (spec 04, D6, OD5): the `HISTORY` codes the Ginecologia/Obstetrícia form
 * preloads in every consultation and writes only when the doctor changes them. LOINC is mapped
 * where a code exists for the same concept. Plausible ranges are physical limits, not clinical
 * targets, and await clinical validation (Dra. Adalfa).
 */

/** A count of events (pregnancies, births…): an integer from 0 to 30. */
function countCode(code: string, loinc: string | null, displayPt: string): ObservationCodeSeed {
  return {
    code,
    loinc,
    displayPt,
    category: "HISTORY",
    valueType: "QUANTITY",
    ucum: "{#}",
    decimals: 0,
    minPlausible: 0,
    maxPlausible: 30,
    answers: null,
  };
}

function codedCode(
  code: string,
  loinc: string | null,
  displayPt: string,
  answers: readonly ObservationCodeAnswer[],
): ObservationCodeSeed {
  return {
    code,
    loinc,
    displayPt,
    category: "HISTORY",
    valueType: "CODED",
    ucum: null,
    decimals: null,
    minPlausible: null,
    maxPlausible: null,
    answers,
  };
}

function dateCode(code: string, loinc: string | null, displayPt: string): ObservationCodeSeed {
  return {
    code,
    loinc,
    displayPt,
    category: "HISTORY",
    valueType: "DATE",
    ucum: null,
    decimals: null,
    minPlausible: null,
    maxPlausible: null,
    answers: null,
  };
}

export const CYCLE_REGULARITY_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "REGULAR", labelPt: "Regular" },
  { code: "IRREGULAR", labelPt: "Irregular" },
  { code: "AMENORRHEA", labelPt: "Amenorreia" },
  { code: "MENOPAUSE", labelPt: "Menopausa" },
];

export const CONTRACEPTIVE_METHOD_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "NONE", labelPt: "Nenhum" },
  { code: "COMBINED_ORAL", labelPt: "Anticoncepcional oral combinado" },
  { code: "PROGESTIN_ONLY_PILL", labelPt: "Pílula só de progestagênio" },
  { code: "INJECTABLE_MONTHLY", labelPt: "Injetável mensal" },
  { code: "INJECTABLE_QUARTERLY", labelPt: "Injetável trimestral" },
  { code: "COPPER_IUD", labelPt: "DIU de cobre" },
  { code: "HORMONAL_IUD", labelPt: "DIU hormonal (SIU-LNG)" },
  { code: "IMPLANT", labelPt: "Implante subdérmico" },
  { code: "CONDOM", labelPt: "Preservativo" },
  { code: "TUBAL_LIGATION", labelPt: "Laqueadura tubária" },
  { code: "PARTNER_VASECTOMY", labelPt: "Vasectomia do parceiro" },
  { code: "OTHER", labelPt: "Outro" },
];

/** Bethesda categories of the Brazilian cytopathology report (Nomenclatura Brasileira, INCA 2012). */
export const CERVICAL_SCREENING_RESULT_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "NILM", labelPt: "Negativo para lesão intraepitelial ou malignidade" },
  { code: "ASC_US", labelPt: "ASC-US" },
  { code: "ASC_H", labelPt: "ASC-H" },
  { code: "LSIL", labelPt: "LSIL (lesão de baixo grau)" },
  { code: "HSIL", labelPt: "HSIL (lesão de alto grau)" },
  { code: "AGC", labelPt: "Atipias em células glandulares" },
  { code: "CARCINOMA", labelPt: "Carcinoma / adenocarcinoma" },
  { code: "UNSATISFACTORY", labelPt: "Amostra insatisfatória" },
];

export const MAMMOGRAPHY_BIRADS_ANSWERS: readonly ObservationCodeAnswer[] = [
  { code: "BIRADS_0", labelPt: "BI-RADS 0 (inconclusivo)" },
  { code: "BIRADS_1", labelPt: "BI-RADS 1 (negativo)" },
  { code: "BIRADS_2", labelPt: "BI-RADS 2 (achado benigno)" },
  { code: "BIRADS_3", labelPt: "BI-RADS 3 (provavelmente benigno)" },
  { code: "BIRADS_4", labelPt: "BI-RADS 4 (suspeito)" },
  { code: "BIRADS_5", labelPt: "BI-RADS 5 (altamente suspeito)" },
  { code: "BIRADS_6", labelPt: "BI-RADS 6 (malignidade comprovada)" },
];

export const GYNECOLOGY_HISTORY_OBSERVATION_CODES: readonly ObservationCodeSeed[] = [
  {
    code: "GYN_MENARCHE_AGE",
    loinc: "42798-9",
    displayPt: "Idade da menarca",
    category: "HISTORY",
    valueType: "QUANTITY",
    ucum: "a",
    decimals: 0,
    minPlausible: 6,
    maxPlausible: 25,
    answers: null,
  },
  {
    code: "GYN_CYCLE_INTERVAL",
    loinc: null,
    displayPt: "Intervalo do ciclo menstrual",
    category: "HISTORY",
    valueType: "QUANTITY",
    ucum: "d",
    decimals: 0,
    minPlausible: 7,
    maxPlausible: 180,
    answers: null,
  },
  codedCode("GYN_CYCLE_REGULARITY", null, "Padrão do ciclo menstrual", CYCLE_REGULARITY_ANSWERS),
  countCode("OB_GRAVIDA", "11996-6", "Gestações (G)"),
  countCode("OB_PARA", "11977-6", "Partos (P)"),
  countCode("OB_ABORTIONS", "11612-9", "Abortos (A)"),
  countCode("OB_CESAREANS", null, "Cesáreas (C)"),
  codedCode("GYN_CONTRACEPTIVE_METHOD", null, "Método contraceptivo", CONTRACEPTIVE_METHOD_ANSWERS),
  dateCode("GYN_LAST_CERVICAL_SCREENING_DATE", null, "Data do último preventivo"),
  codedCode(
    "GYN_LAST_CERVICAL_SCREENING_RESULT",
    null,
    "Resultado do último preventivo",
    CERVICAL_SCREENING_RESULT_ANSWERS,
  ),
  dateCode("GYN_LAST_MAMMOGRAPHY_DATE", null, "Data da última mamografia"),
  codedCode(
    "GYN_LAST_MAMMOGRAPHY_BIRADS",
    null,
    "Resultado da última mamografia (BI-RADS)",
    MAMMOGRAPHY_BIRADS_ANSWERS,
  ),
];
