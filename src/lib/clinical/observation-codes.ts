import { GYNECOLOGY_HISTORY_OBSERVATION_CODES } from "./gynecology-history-codes";
import {
  SHIPPED_ULTRASOUND_EXAM_DEFINITIONS,
  ultrasoundObservationCodeSeeds,
} from "./ultrasound/exam-catalog";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS, VITAL_SIGN_SOURCES } from "./vital-sign-codes";
import type { VitalSignCode } from "./vital-sign-codes";
import { LAB_OBSERVATION_CODES } from "./lab-observation-codes";
import { PEDIATRIC_HISTORY_OBSERVATION_CODES } from "./pediatric-observation-codes";

/**
 * Coded observations (spec 04, D2; ADR 0004): every measured or recorded clinical value — vital
 * signs, lab analytes, form measurements, prick tests, ultrasound measurements, history — is a row
 * of `observations` whose `code` is a key of the global `observation_codes` catalog. The catalog is
 * curated by the platform with its own readable keys and a LOINC mapping when one exists (OD3).
 * This module has no server dependencies so client components can import it.
 */
export const OBSERVATION_CATEGORIES = [
  "VITAL",
  "ANTHROPOMETRY",
  "LAB",
  "ALLERGY_TEST",
  "ULTRASOUND",
  "HISTORY",
  "SCORE",
] as const;

export type ObservationCategory = (typeof OBSERVATION_CATEGORIES)[number];

/** Which value column a code fills: `value`, `value_text`, `value_code` or `value_date`. */
export const OBSERVATION_VALUE_TYPES = ["QUANTITY", "TEXT", "CODED", "DATE"] as const;

export type ObservationValueType = (typeof OBSERVATION_VALUE_TYPES)[number];

/**
 * Where an observation comes from. `AI_EXTRACTION` is reserved for spec 06 (values read from a lab
 * PDF, pending the doctor's review); nothing writes it yet.
 */
export const OBSERVATION_SOURCES = [...VITAL_SIGN_SOURCES, "EXAM_RESULT", "AI_EXTRACTION"] as const;

export type ObservationSource = (typeof OBSERVATION_SOURCES)[number];

export const OBSERVATION_INTERPRETATIONS = [
  "NORMAL",
  "LOW",
  "HIGH",
  "CRITICAL_LOW",
  "CRITICAL_HIGH",
  "ABNORMAL",
  "POSITIVE",
  "NEGATIVE",
  "EQUIVOCAL",
] as const;

export type ObservationInterpretation = (typeof OBSERVATION_INTERPRETATIONS)[number];

/** `DAY` for history known only by its date; `INSTANT` for a value measured at a moment. */
export const EFFECTIVE_DATE_PRECISIONS = ["DAY", "INSTANT"] as const;

export type EffectiveDatePrecision = (typeof EFFECTIVE_DATE_PRECISIONS)[number];

/** One closed answer of a `CODED` observation code. */
export interface ObservationCodeAnswer {
  readonly code: string;
  readonly labelPt: string;
  /** Whether this answer reads as normal: any other answer interprets as `ABNORMAL`. */
  readonly normal?: boolean | undefined;
}

/** Sexes a default reference range can be specific to (`null`: both). */
export type ReferenceRangeSex = "FEMALE" | "MALE";

/** A default reference range of a code, by sex and age band: `observation_code_reference_ranges`. */
export interface ObservationReferenceRangeSeed {
  readonly biologicalSex: ReferenceRangeSex | null;
  /** Inclusive lower and exclusive upper age bound, in days; `null` is unbounded. */
  readonly ageFromDays: number | null;
  readonly ageToDays: number | null;
  readonly low: number | null;
  readonly high: number | null;
  readonly text: string | null;
}

/** A row of `observation_codes` as the platform ships it. */
export interface ObservationCodeSeed {
  readonly code: string;
  readonly loinc: string | null;
  readonly displayPt: string;
  readonly category: ObservationCategory;
  readonly valueType: ObservationValueType;
  /** Required for `QUANTITY`. */
  readonly ucum: string | null;
  readonly decimals: number | null;
  /** Physically possible range (not the reference range): the database refuses values outside it. */
  readonly minPlausible: number | null;
  readonly maxPlausible: number | null;
  /** Required for `CODED`: the only accepted `value_code`s. */
  readonly answers: readonly ObservationCodeAnswer[] | null;
  /** Catalog default range for any patient (pending clinical validation); omitted means none. */
  readonly defaultReferenceLow?: number | null;
  readonly defaultReferenceHigh?: number | null;
  readonly defaultReferenceText?: string | null;
  /** Default ranges by sex and age; when given, they replace the rows the catalog held for the code. */
  readonly referenceRanges?: readonly ObservationReferenceRangeSeed[];
}

/** Decimals a vital sign is shown and typed with. */
const VITAL_DECIMALS: Readonly<Record<VitalSignCode, number>> = {
  BP_SYSTOLIC: 0,
  BP_DIASTOLIC: 0,
  HEART_RATE: 0,
  RESPIRATORY_RATE: 0,
  TEMPERATURE: 1,
  SPO2: 0,
  WEIGHT: 2,
  HEIGHT: 1,
  CAPILLARY_GLUCOSE: 0,
  HEAD_CIRCUMFERENCE: 1,
};

/** The ten vital signs of spec 03, keeping their keys: the `VITAL` category of the catalog. */
const VITAL_OBSERVATION_CODES: readonly ObservationCodeSeed[] = VITAL_SIGN_CODES.map((code) => {
  const definition = VITAL_SIGN_DEFINITIONS[code];
  return {
    code,
    loinc: definition.loinc,
    displayPt: definition.labelPt,
    category: "VITAL",
    valueType: "QUANTITY",
    ucum: definition.ucum,
    decimals: VITAL_DECIMALS[code],
    minPlausible: definition.min,
    maxPlausible: definition.max,
    answers: null,
  };
});

/**
 * The codes of the Alergologia form (spec 04, D7): the wheal of each prick test allergen, whose
 * `qualifier` names the allergen. The plausible maximum is the form's (`PRICK_MAX_MM`).
 */
const ALLERGY_TEST_OBSERVATION_CODES: readonly ObservationCodeSeed[] = [
  {
    code: "PRICK_WHEAL_MM",
    loinc: null,
    displayPt: "Prick test — pápula (mm)",
    category: "ALLERGY_TEST",
    valueType: "QUANTITY",
    ucum: "mm",
    decimals: 1,
    minPlausible: 0,
    maxPlausible: 100,
    answers: null,
  },
];

/**
 * Every code the platform ships; the bootstrap upserts them before the application opens. The
 * ultrasound codes come from the exam definitions that declare them (spec 04, D8).
 */
export const OBSERVATION_CODE_SEEDS: readonly ObservationCodeSeed[] = [
  ...VITAL_OBSERVATION_CODES,
  ...ALLERGY_TEST_OBSERVATION_CODES,
  ...LAB_OBSERVATION_CODES,
  // Ginecologia/Obstetrícia history (spec 04, ticket 10).
  ...GYNECOLOGY_HISTORY_OBSERVATION_CODES,
  // Pediatria birth history (spec 04, ticket 09).
  ...PEDIATRIC_HISTORY_OBSERVATION_CODES,
  ...ultrasoundObservationCodeSeeds(SHIPPED_ULTRASOUND_EXAM_DEFINITIONS),
];
