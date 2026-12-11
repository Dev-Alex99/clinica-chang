import type { ObservationCodeSeed } from "./observation-codes";

/**
 * Birth history of Pediatria (spec 04, D6, OD5): `HISTORY` observations the form preloads at each
 * consultation and the signature writes only when the doctor changed them. The weight, length or
 * height and head circumference of the consultation stay the `VITAL` codes of spec 03, so triage
 * and consultation measurements form one series. Plausible ranges pending clinical validation
 * (Dra. Adalfa). Kept apart from the other catalog blocks; ship it through `OBSERVATION_CODE_SEEDS`.
 */
export const BIRTH_HISTORY_CODES = {
  birthWeight: "BIRTH_WEIGHT",
  gestationalAgeWeeks: "BIRTH_GESTATIONAL_AGE_WEEKS",
  gestationalAgeDays: "BIRTH_GESTATIONAL_AGE_DAYS",
  apgar1: "APGAR_1_MIN",
  apgar5: "APGAR_5_MIN",
  deliveryType: "BIRTH_DELIVERY_TYPE",
} as const;

export const DELIVERY_TYPE_ANSWERS = [
  { code: "VAGINAL", labelPt: "Parto vaginal" },
  { code: "INSTRUMENTAL", labelPt: "Parto vaginal instrumental (fórceps ou vácuo)" },
  { code: "CESAREAN", labelPt: "Cesárea" },
] as const;

function quantity(
  code: string,
  loinc: string | null,
  displayPt: string,
  ucum: string,
  minPlausible: number,
  maxPlausible: number,
): ObservationCodeSeed {
  return {
    code,
    loinc,
    displayPt,
    category: "HISTORY",
    valueType: "QUANTITY",
    ucum,
    decimals: 0,
    minPlausible,
    maxPlausible,
    answers: null,
  };
}

export const PEDIATRIC_HISTORY_OBSERVATION_CODES: readonly ObservationCodeSeed[] = [
  quantity(BIRTH_HISTORY_CODES.birthWeight, "8339-4", "Peso ao nascer (g)", "g", 200, 7000),
  quantity(
    BIRTH_HISTORY_CODES.gestationalAgeWeeks,
    null,
    "Idade gestacional ao nascer (semanas)",
    "wk",
    20,
    45,
  ),
  quantity(
    BIRTH_HISTORY_CODES.gestationalAgeDays,
    null,
    "Idade gestacional ao nascer (dias além das semanas)",
    "d",
    0,
    6,
  ),
  quantity(BIRTH_HISTORY_CODES.apgar1, "9272-6", "Apgar no 1º minuto", "{score}", 0, 10),
  quantity(BIRTH_HISTORY_CODES.apgar5, "9274-2", "Apgar no 5º minuto", "{score}", 0, 10),
  {
    code: BIRTH_HISTORY_CODES.deliveryType,
    loinc: null,
    displayPt: "Tipo de parto",
    category: "HISTORY",
    valueType: "CODED",
    ucum: null,
    decimals: null,
    minPlausible: null,
    maxPlausible: null,
    answers: DELIVERY_TYPE_ANSWERS,
  },
];
