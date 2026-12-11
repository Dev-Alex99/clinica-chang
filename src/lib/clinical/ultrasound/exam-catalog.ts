import type { ObservationCodeSeed } from "../observation-codes";
import { ABDOMEN_TOTAL_V1 } from "./definitions/abdomen-total-v1";
import { DOPPLER_ARTERIAL_LOWER_LIMBS_V1 } from "./definitions/doppler-arterial-lower-limbs-v1";
import { DOPPLER_CAROTID_VERTEBRAL_V1 } from "./definitions/doppler-carotid-vertebral-v1";
import { DOPPLER_VENOUS_LOWER_LIMBS_V1 } from "./definitions/doppler-venous-lower-limbs-v1";
import { ADNEXA_V1 } from "./definitions/adnexa-v1";
import { BREAST_V1 } from "./definitions/breast-v1";
import { ABDOMEN_TOTAL_V2 } from "./definitions/abdomen-total-v2";
import { ABDOMEN_UPPER_V1 } from "./definitions/abdomen-upper-v1";
import { URINARY_TRACT_V1 } from "./definitions/urinary-tract-v1";
import { PELVIC_TRANSABDOMINAL_V1 } from "./definitions/pelvic-transabdominal-v1";
import { PELVIC_TRANSVAGINAL_V1 } from "./definitions/pelvic-transvaginal-v1";
import { PROSTATE_ABDOMINAL_V1 } from "./definitions/prostate-abdominal-v1";
import { PROSTATE_TRANSRECTAL_V1 } from "./definitions/prostate-transrectal-v1";
import { SCROTAL_V1 } from "./definitions/scrotal-v1";
import { SOFT_TISSUE_V1 } from "./definitions/soft-tissue-v1";
import { CERVICAL_V1 } from "./definitions/cervical-v1";
import { OBSTETRIC_V1 } from "./definitions/obstetric-v1";
import { OBSTETRIC_V2 } from "./definitions/obstetric-v2";
import { OBSTETRIC_FIRST_TRIMESTER_V1 } from "./definitions/obstetric-first-trimester-v1";
import { OBSTETRIC_MORPHOLOGY_V1 } from "./definitions/obstetric-morphology-v1";
import { THYROID_V1 } from "./definitions/thyroid-v1";
import { ultrasoundExamDefinitionSchema } from "./exam-definition";
import type { UltrasoundExamDefinition } from "./exam-definition";

/**
 * The catalogue of ultrasound exam definitions (spec 04, D8): every version the platform ships,
 * kept forever so a signed report is read and exported with its own version. The engine looks
 * definitions up here by `(key, version)`; nothing else knows an exam type.
 */

/** Every shipped version, in the order the exam type picker lists them. Never remove an entry. */
export const SHIPPED_ULTRASOUND_EXAM_DEFINITIONS: readonly UltrasoundExamDefinition[] = [
  ABDOMEN_TOTAL_V1,
  THYROID_V1,
  OBSTETRIC_V1,
  DOPPLER_VENOUS_LOWER_LIMBS_V1,
  DOPPLER_ARTERIAL_LOWER_LIMBS_V1,
  DOPPLER_CAROTID_VERTEBRAL_V1,
  OBSTETRIC_FIRST_TRIMESTER_V1,
  OBSTETRIC_V2,
  OBSTETRIC_MORPHOLOGY_V1,
  BREAST_V1,
  ADNEXA_V1,
  ABDOMEN_TOTAL_V2,
  ABDOMEN_UPPER_V1,
  URINARY_TRACT_V1,
  PELVIC_TRANSABDOMINAL_V1,
  PELVIC_TRANSVAGINAL_V1,
  PROSTATE_ABDOMINAL_V1,
  PROSTATE_TRANSRECTAL_V1,
  SCROTAL_V1,
  SOFT_TISSUE_V1,
  CERVICAL_V1,
];

/** The exam type a new report starts with; the doctor picks another before writing. */
export const DEFAULT_ULTRASOUND_EXAM_DEFINITION: UltrasoundExamDefinition = ABDOMEN_TOTAL_V2;

function catalogKey(key: string, version: number): string {
  return `${key}@${String(version)}`;
}

const definitions = new Map<string, UltrasoundExamDefinition>(
  SHIPPED_ULTRASOUND_EXAM_DEFINITIONS.map((definition) => [
    catalogKey(definition.key, definition.version),
    definition,
  ]),
);

/**
 * Adds a definition to the catalogue after validating it, so a type that exists only as data
 * (a test's definition today, a definition stored by the clinic in F7-E2 tomorrow) runs on the same
 * engine. A `(key, version)` already present is refused: a published version never changes.
 */
export function registerUltrasoundExamDefinition(input: unknown): UltrasoundExamDefinition {
  const definition = ultrasoundExamDefinitionSchema.parse(input);
  const key = catalogKey(definition.key, definition.version);
  if (definitions.has(key)) {
    throw new Error(`Ultrasound exam definition ${key} is already published`);
  }
  definitions.set(key, definition);
  return definition;
}

/** The definition a report was written with, or `undefined` when the catalogue has no such version. */
export function ultrasoundExamDefinition(
  key: string,
  version: number,
): UltrasoundExamDefinition | undefined {
  return definitions.get(catalogKey(key, version));
}

/** The latest version of each exam type: what a new report may choose. */
export function currentUltrasoundExamDefinitions(): readonly UltrasoundExamDefinition[] {
  const latest = new Map<string, UltrasoundExamDefinition>();
  for (const definition of definitions.values()) {
    const current = latest.get(definition.key);
    if (current === undefined || current.version < definition.version) {
      latest.set(definition.key, definition);
    }
  }
  return [...latest.values()];
}

/**
 * The `observation_codes` rows the definitions declare (category `ULTRASOUND`), one per code. The
 * bootstrap upserts them, so a new measurement never needs the catalog edited by hand. Two
 * declarations of one code must agree on everything but the qualifier.
 */
export function ultrasoundObservationCodeSeeds(
  sources: readonly UltrasoundExamDefinition[],
): ObservationCodeSeed[] {
  const seeds = new Map<string, ObservationCodeSeed>();
  for (const definition of sources) {
    const quantities = definition.measurements.map((measurement): ObservationCodeSeed => ({
      code: measurement.observationCode,
      loinc: null,
      displayPt: measurement.codeDisplayPt,
      category: "ULTRASOUND",
      valueType: "QUANTITY",
      ucum: measurement.ucum,
      decimals: measurement.decimals,
      minPlausible: measurement.minPlausible,
      maxPlausible: measurement.maxPlausible,
      answers: null,
    }));
    const coded = (definition.codedFields ?? []).map((field): ObservationCodeSeed => ({
      code: field.observationCode,
      loinc: null,
      displayPt: field.codeDisplayPt,
      category: "ULTRASOUND",
      valueType: "CODED",
      ucum: null,
      decimals: null,
      minPlausible: null,
      maxPlausible: null,
      answers: field.options.map((option) => ({
        code: option.code,
        labelPt: option.labelPt,
        normal: option.normal,
      })),
    }));
    for (const seed of [...quantities, ...coded]) {
      const existing = seeds.get(seed.code);
      if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(seed)) {
        throw new Error(
          `Observation code ${seed.code} is declared differently by ${definition.key} v${String(definition.version)}`,
        );
      }
      seeds.set(seed.code, seed);
    }
  }
  return [...seeds.values()];
}
