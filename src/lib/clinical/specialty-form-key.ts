import { z } from "zod";
import type { RecordDomain } from "@/db/schema/enums";
import type { SpecialtyPayload } from "./clinical-schemas";
import { GENERAL_MEDICINE_V2 } from "./forms/definitions/general-medicine-v2";
import { GYNECOLOGY_OBSTETRICS_V1 } from "./forms/definitions/gynecology-obstetrics-v1";
import { PEDIATRICS_V1 } from "./forms/definitions/pediatrics-v1";
import { DEFAULT_ULTRASOUND_EXAM_DEFINITION } from "./ultrasound/exam-catalog";
import { newUltrasoundReportValues } from "./ultrasound/report-payload";

/**
 * The clinical form of a specialty comes from `specialties.payload_schema_key`, through this closed
 * map. It is never inferred from the specialty's name or code.
 */
export const MEDICAL_FORM_KEYS = [
  "CLINICA_GERAL",
  "ALERGOLOGIA",
  "ULTRASSONOGRAFIA",
  "GINECOLOGIA_OBSTETRICIA",
  "PEDIATRIA",
] as const;
export type MedicalFormKey = (typeof MEDICAL_FORM_KEYS)[number];

export const medicalFormKeySchema = z.enum(MEDICAL_FORM_KEYS, {
  errorMap: () => ({ message: "Formulário clínico inválido." }),
});

export const DEFAULT_MEDICAL_FORM_KEY: MedicalFormKey = "CLINICA_GERAL";

export const MEDICAL_FORM_KEY_LABELS: Readonly<Record<MedicalFormKey, string>> = {
  CLINICA_GERAL: "Clínica Geral",
  ALERGOLOGIA: "Alergologia e Imunologia",
  ULTRASSONOGRAFIA: "Ultrassonografia",
  GINECOLOGIA_OBSTETRICIA: "Ginecologia/Obstetrícia",
  PEDIATRIA: "Pediatria",
};

/** The `payload_schema_key` of each medical form; the deploy bootstrap ships them to `payload_schemas`. */
export const MEDICAL_PAYLOAD_SCHEMA_KEYS: Readonly<Record<MedicalFormKey, string>> = {
  CLINICA_GERAL: "general_medicine_v1",
  ALERGOLOGIA: "allergy_immunology_v1",
  ULTRASSONOGRAFIA: "ultrasound_v1",
  GINECOLOGIA_OBSTETRICIA: "gynecology_obstetrics_v1",
  PEDIATRIA: "pediatrics_v1",
};

export const PSYCHOLOGY_PAYLOAD_SCHEMA_KEY = "psychology_v1";

/** The medical form a `payload_schema_key` opens, or `null` when it is not a medical form. */
export function formKeyForPayloadSchemaKey(payloadSchemaKey: string | null): MedicalFormKey | null {
  return (
    MEDICAL_FORM_KEYS.find((key) => MEDICAL_PAYLOAD_SCHEMA_KEYS[key] === payloadSchemaKey) ?? null
  );
}

/**
 * The `payload_schema_key` a specialty stores. Psychology always uses the isolated psychology
 * record; a medical specialty uses `formKey`, else its current medical form, else Clínica Geral.
 */
export function payloadSchemaKeyFor(
  recordDomain: RecordDomain,
  formKey?: MedicalFormKey,
  currentPayloadSchemaKey: string | null = null,
): string {
  if (recordDomain === "PSYCHOLOGY") {
    return PSYCHOLOGY_PAYLOAD_SCHEMA_KEY;
  }
  const resolved =
    formKey ?? formKeyForPayloadSchemaKey(currentPayloadSchemaKey) ?? DEFAULT_MEDICAL_FORM_KEY;
  return MEDICAL_PAYLOAD_SCHEMA_KEYS[resolved];
}

/**
 * An empty payload of a clinical form, as a new prontuário starts: the current version of the
 * form (Clínica Geral is on the form engine, spec 04 D5; Alergologia v2 has its prick test widget, D7).
 */
export function createDefaultSpecialtyPayload(formKey: MedicalFormKey): SpecialtyPayload {
  switch (formKey) {
    case "CLINICA_GERAL":
      return { specialty: "CLINICA_GERAL", schemaVersion: GENERAL_MEDICINE_V2.version, values: {} };
    case "ALERGOLOGIA":
      return {
        specialty: "ALERGOLOGIA",
        schemaVersion: 2,
        values: { triggers: [], prickTest: null },
      };
    case "ULTRASSONOGRAFIA":
      // A new report starts as the first exam type of the catalogue, with its normal phrases.
      return {
        specialty: "ULTRASSONOGRAFIA",
        schemaVersion: 2,
        values: newUltrasoundReportValues(DEFAULT_ULTRASOUND_EXAM_DEFINITION),
      };
    case "GINECOLOGIA_OBSTETRICIA":
      return {
        specialty: "GINECOLOGIA_OBSTETRICIA",
        schemaVersion: GYNECOLOGY_OBSTETRICS_V1.version,
        values: {},
      };
    case "PEDIATRIA":
      return { specialty: "PEDIATRIA", schemaVersion: PEDIATRICS_V1.version, values: {} };
  }
}

/** The payload version a new prontuário of `formKey` is created with (spec 04, D5). */
export function currentPayloadSchemaVersion(formKey: MedicalFormKey): number {
  return createDefaultSpecialtyPayload(formKey).schemaVersion;
}

/** The versioned schema key stored in `clinical_records.schema_version` for a payload. */
export function schemaVersionKeyFor(payload: SpecialtyPayload): string {
  switch (payload.specialty) {
    case "CLINICA_GERAL":
      return `general_medicine_v${payload.schemaVersion}`;
    case "ALERGOLOGIA":
      return `allergy_immunology_v${payload.schemaVersion}`;
    case "ULTRASSONOGRAFIA":
      return `ultrasound_v${payload.schemaVersion}`;
    case "GINECOLOGIA_OBSTETRICIA":
      return `gynecology_obstetrics_v${payload.schemaVersion}`;
    case "PEDIATRIA":
      return `pediatrics_v${payload.schemaVersion}`;
  }
}
