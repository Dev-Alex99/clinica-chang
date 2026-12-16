import { z } from "zod";
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SEVERITIES,
  ALLERGY_STATUSES,
  ALLERGY_VERIFICATIONS,
  CONDITION_STATUSES,
} from "@/db/schema/enums";
import { copyForwardProvenanceSchema } from "./copy-forward";
import { GENERAL_MEDICINE_V2 } from "./forms/definitions/general-medicine-v2";
import { GYNECOLOGY_OBSTETRICS_V1 } from "./forms/definitions/gynecology-obstetrics-v1";
import { PEDIATRICS_V1 } from "./forms/definitions/pediatrics-v1";
import { PEDIATRICS_V2 } from "./forms/definitions/pediatrics-v2";
import { formPayloadSchema } from "./forms/form-payload-schema";
import { prickTestSchema } from "./prick-test";
import {
  payloadVariant,
  specialtyPayloadUnion,
  versionedPayloadSchema,
} from "./specialty-payload-union";
import { ultrasoundReportAnyValuesSchema } from "./ultrasound/report-payload";
import { VITAL_SIGN_DEFINITIONS } from "./vital-sign-codes";
import type { VitalSignCode } from "./vital-sign-codes";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CLINICAL_CODE_REGEX = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function normalizeClinicalCode(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim().toUpperCase();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableText = (maxLength: number) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().max(maxLength, `Deve ter no máximo ${maxLength} caracteres.`).nullable().optional(),
  );

const clinicalCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, "Código clínico inválido.")
  .max(10, "Código clínico deve ter no máximo 10 caracteres.")
  .regex(CLINICAL_CODE_REGEX, "Formato de código clínico inválido.");

const optionalNullableClinicalCodeSchema = z.preprocess(
  normalizeClinicalCode,
  clinicalCodeSchema.nullable().optional(),
);

export const clinicalRecordIdParamSchema = z
  .string()
  .uuid("Identificador do prontuário clínico inválido.");

export const allergyIdParamSchema = z.string().uuid("Identificador da alergia inválido.");

/**
 * A value rounded half up to the two decimals of `observations.value` (numeric(7,2)),
 * read from its decimal text so 3.455 becomes 3.46 as PostgreSQL would store it.
 */
function toStoredDecimals(value: number): number {
  const text = String(value);
  return text.includes("e") ? Math.round(value * 100) / 100 : Math.round(Number(`${text}e2`)) / 100;
}

function vitalValueSchema(code: VitalSignCode) {
  const { min, max, integer } = VITAL_SIGN_DEFINITIONS[code];
  // Review N12: an unrounded value never equals the stored one, so every save re-recorded it.
  const number = integer
    ? z.number().int().min(min).max(max)
    : z.number().min(min).max(max).transform(toStoredDecimals);
  return number.nullable().optional();
}

/** The measured values of a vital signs form; ranges from `VITAL_SIGN_DEFINITIONS`. */
export const vitalValuesSchema = z.object({
  bpSystolic: vitalValueSchema("BP_SYSTOLIC"),
  bpDiastolic: vitalValueSchema("BP_DIASTOLIC"),
  heartRate: vitalValueSchema("HEART_RATE"),
  respiratoryRate: vitalValueSchema("RESPIRATORY_RATE"),
  temperatureC: vitalValueSchema("TEMPERATURE"),
  spo2: vitalValueSchema("SPO2"),
  weightKg: vitalValueSchema("WEIGHT"),
  heightCm: vitalValueSchema("HEIGHT"),
  capillaryGlucoseMgDl: vitalValueSchema("CAPILLARY_GLUCOSE"),
  headCircumferenceCm: vitalValueSchema("HEAD_CIRCUMFERENCE"),
});

/**
 * The `vital_signs` snapshot of a prontuário. `triageId` names the reception triage the doctor
 * brought in ("Usar no prontuário"): signing skips the values that did not change (spec 03, D2).
 */
export const vitalsSchema = vitalValuesSchema.extend({
  triageId: z.string().uuid("Identificador da triagem inválido.").nullable().optional(),
});

/**
 * `vitals` of a Clínica Geral payload saved before spec 03, with the ranges of that time, so old
 * drafts and signed records still parse. The workspace no longer writes it; spec 04 removes it.
 */
const legacyPayloadVitalsSchema = z.object({
  bpSystolic: z.number().int().min(30).max(350).nullable().optional(),
  bpDiastolic: z.number().int().min(20).max(250).nullable().optional(),
  heartRate: z.number().int().min(20).max(300).nullable().optional(),
  temperatureC: z.number().min(30).max(45).nullable().optional(),
  spo2: z.number().int().min(50).max(100).nullable().optional(),
  weightKg: z.number().positive().max(500).nullable().optional(),
  heightCm: z.number().positive().max(300).nullable().optional(),
});

export const clinicaGeralPayloadSchema = z.object({
  specialty: z.literal("CLINICA_GERAL"),
  schemaVersion: z.literal(1),
  /** Read-only legacy field: vital signs now live in the record's `vitalSigns` (spec 03, D2). */
  vitals: legacyPayloadVitalsSchema.optional(),
  physicalExam: optionalNullableText(10000),
  followUpDays: z.number().int().min(0).max(3650).nullable().optional(),
});

export const prickTestResultSchema = z.object({
  allergen: z.string().trim().min(1, "Alérgeno é obrigatório.").max(200),
  whealMm: z.number().min(0, "Diâmetro da pápula não pode ser negativo.").max(100),
  positive: z.boolean(),
});

export const immunotherapyProtocolSchema = z.object({
  vaccineName: z.string().trim().min(1, "Nome da vacina é obrigatório.").max(200),
  dose: z.string().trim().min(1, "Dose é obrigatória.").max(100),
  batch: optionalNullableText(100),
  nextDoseDate: z.preprocess(
    normalizeOptionalText,
    z
      .string()
      .regex(ISO_DATE_REGEX, "Data da próxima dose deve estar no formato AAAA-MM-DD.")
      .nullable()
      .optional(),
  ),
  observationMinutes: z.number().int().min(0).max(480).nullable().optional(),
});

const allergyTriggersSchema = z.array(z.string().trim().min(1).max(200)).max(100).default([]);

/** Alergologia v1: the flat payload of before spec 04, with the simple prick grid. */
export const alergologiaPayloadSchema = z.object({
  specialty: z.literal("ALERGOLOGIA"),
  schemaVersion: z.literal(1),
  triggers: allergyTriggersSchema,
  prickTestResults: z.array(prickTestResultSchema).max(100).default([]),
  immunotherapyProtocol: immunotherapyProtocolSchema.nullable().optional(),
  anaphylaxisActionPlan: optionalNullableText(5000),
});

/**
 * Alergologia v2 (spec 04, D7): prick test 2.0 with panel, controls, wheal and erythema. The v1
 * single-object immunotherapy protocol and free-text anaphylaxis plan are not part of it: v2
 * records them in `immunotherapy_courses` and the ANAPHYLAXIS_ACTION_PLAN document.
 */
export const alergologiaV2PayloadSchema = versionedPayloadSchema(
  "ALERGOLOGIA",
  2,
  z
    .object({
      triggers: allergyTriggersSchema,
      prickTest: prickTestSchema.nullable().default(null),
    })
    .strict("Campo não permitido no formulário de Alergologia."),
);

export const ultrasoundFindingSchema = z.object({
  region: z.string().trim().min(1, "Região anatômica é obrigatória.").max(200),
  description: z.string().trim().min(1, "Descrição do achado é obrigatória.").max(5000),
});

export const ultrassonografiaPayloadSchema = z.object({
  specialty: z.literal("ULTRASSONOGRAFIA"),
  schemaVersion: z.literal(1),
  examType: z.string().trim().min(1, "Tipo de exame é obrigatório.").max(200),
  clinicalIndication: optionalNullableText(2000),
  equipment: optionalNullableText(200),
  probe: optionalNullableText(200),
  findingsByRegion: z.array(ultrasoundFindingSchema).max(100).default([]),
  conclusion: optionalNullableText(5000),
  recommendations: optionalNullableText(3000),
});

/** Clínica Geral v2 (spec 04, D5): the form engine's envelope, compiled from its definition. */
export const generalMedicineV2PayloadSchema = formPayloadSchema(GENERAL_MEDICINE_V2);
/** Pediatria v1 (spec 04, D6): the form engine's envelope, compiled from its definition. */
export const pediatricsV1PayloadSchema = formPayloadSchema(PEDIATRICS_V1);
/** Pediatria v2 (T-PED-3): the milestones of the Caderneta da Criança, 6ª ed. */
export const pediatricsV2PayloadSchema = formPayloadSchema(PEDIATRICS_V2);

/** Ginecologia/Obstetrícia v1 (spec 04, D6), compiled from its definition. */
export const gynecologyObstetricsV1PayloadSchema = formPayloadSchema(GYNECOLOGY_OBSTETRICS_V1);

/**
 * Ultrassonografia v2 (spec 04, D8): the report of one exam definition, validated against the
 * definition it names (`values.examTemplateKey`, `values.examTemplateVersion`).
 */
export const ultrassonografiaV2PayloadSchema = versionedPayloadSchema(
  "ULTRASSONOGRAFIA",
  2,
  ultrasoundReportAnyValuesSchema,
);

export type ClinicaGeralPayload = z.infer<typeof clinicaGeralPayloadSchema>;
export type GeneralMedicineV2Payload = z.infer<typeof generalMedicineV2PayloadSchema>;
export type AlergologiaV1Payload = z.infer<typeof alergologiaPayloadSchema>;
export type AlergologiaV2Payload = z.infer<typeof alergologiaV2PayloadSchema>;
export type AlergologiaPayload = AlergologiaV1Payload | AlergologiaV2Payload;
export type GynecologyObstetricsV1Payload = z.infer<typeof gynecologyObstetricsV1PayloadSchema>;
export type UltrassonografiaPayload = z.infer<typeof ultrassonografiaPayloadSchema>;
export type UltrassonografiaV2Payload = z.infer<typeof ultrassonografiaV2PayloadSchema>;
export type PediatricsV1Payload = z.infer<typeof pediatricsV1PayloadSchema>;
export type PediatricsV2Payload = z.infer<typeof pediatricsV2PayloadSchema>;
/** Every payload version a prontuário may carry, keyed by `(specialty, schemaVersion)`. */
export type SpecialtyPayload =
  | ClinicaGeralPayload
  | GeneralMedicineV2Payload
  | AlergologiaPayload
  | UltrassonografiaPayload
  | UltrassonografiaV2Payload
  | GynecologyObstetricsV1Payload
  | PediatricsV1Payload
  | PediatricsV2Payload;
/** A payload written by the form engine: `{ specialty, schemaVersion, values }`. */
export type FormEnginePayload =
  | GeneralMedicineV2Payload
  | GynecologyObstetricsV1Payload
  | PediatricsV1Payload
  | PediatricsV2Payload;
export type SpecialtyPayloadInput =
  | z.input<typeof clinicaGeralPayloadSchema>
  | z.input<typeof generalMedicineV2PayloadSchema>
  | z.input<typeof alergologiaPayloadSchema>
  | z.input<typeof alergologiaV2PayloadSchema>
  | z.input<typeof ultrassonografiaPayloadSchema>
  | z.input<typeof ultrassonografiaV2PayloadSchema>
  | z.input<typeof gynecologyObstetricsV1PayloadSchema>
  | z.input<typeof pediatricsV1PayloadSchema>
  | z.input<typeof pediatricsV2PayloadSchema>;

export const specialtyPayloadSchema = specialtyPayloadUnion<
  SpecialtyPayload,
  SpecialtyPayloadInput
>([
  payloadVariant(clinicaGeralPayloadSchema),
  payloadVariant(generalMedicineV2PayloadSchema),
  payloadVariant(alergologiaPayloadSchema),
  payloadVariant(alergologiaV2PayloadSchema),
  payloadVariant(ultrassonografiaPayloadSchema),
  payloadVariant(ultrassonografiaV2PayloadSchema),
  payloadVariant(gynecologyObstetricsV1PayloadSchema),
  payloadVariant(pediatricsV1PayloadSchema),
  payloadVariant(pediatricsV2PayloadSchema),
]);

export const createClinicalRecordSchema = z
  .object({
    encounterId: z.string().uuid("Identificador do atendimento inválido."),
    patientId: z.string().uuid("Identificador do paciente inválido.").optional(),
    subjective: optionalNullableText(20000),
    objective: optionalNullableText(20000),
    assessment: optionalNullableText(20000),
    plan: optionalNullableText(20000),
    vitalSigns: vitalsSchema.nullable().optional(),
    primaryCid10Code: optionalNullableClinicalCodeSchema,
    secondaryCid10Codes: z.array(clinicalCodeSchema).max(20).optional().default([]),
    ciap2Codes: z.array(clinicalCodeSchema).max(20).optional().default([]),
    specialtyPayload: specialtyPayloadSchema,
  })
  // The prontuário always takes the encounter's specialty: a `specialtyId` (or any unknown field) is refused.
  .strict("Campo não permitido: a especialidade do prontuário é sempre a do atendimento.");

export const updateClinicalRecordSchema = z
  .object({
    /** `updatedAt` of the version being edited; a newer stored version rejects the write. */
    expectedUpdatedAt: z.string().datetime().optional(),
    /** Random id of the editor instance; a retry after a lost response is not a conflict. */
    editorId: z.string().uuid().optional(),
    subjective: optionalNullableText(20000),
    objective: optionalNullableText(20000),
    assessment: optionalNullableText(20000),
    plan: optionalNullableText(20000),
    vitalSigns: vitalsSchema.nullable().optional(),
    primaryCid10Code: optionalNullableClinicalCodeSchema,
    secondaryCid10Codes: z.array(clinicalCodeSchema).max(20).optional(),
    ciap2Codes: z.array(clinicalCodeSchema).max(20).optional(),
    specialtyPayload: specialtyPayloadSchema.optional(),
    /** Copy-forward provenance (spec 03, D7), written by the autosave. */
    copyForward: copyForwardProvenanceSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.subjective !== undefined ||
      data.objective !== undefined ||
      data.assessment !== undefined ||
      data.plan !== undefined ||
      data.vitalSigns !== undefined ||
      data.primaryCid10Code !== undefined ||
      data.secondaryCid10Codes !== undefined ||
      data.ciap2Codes !== undefined ||
      data.specialtyPayload !== undefined ||
      data.copyForward !== undefined,
    {
      message: "Informe ao menos um campo para atualização do prontuário.",
    },
  );

export const listClinicalRecordsQuerySchema = z
  .object({
    patientId: z.string().uuid("Identificador do paciente inválido.").optional(),
    encounterId: z.string().uuid("Identificador do atendimento inválido.").optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
    offset: z.coerce.number().int().min(0).max(10000).optional().default(0),
  })
  .refine((data) => data.patientId !== undefined || data.encounterId !== undefined, {
    message: "Informe patientId ou encounterId para listar prontuários clínicos.",
  });

export const createAddendumSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Informe o motivo do adendo (mínimo 3 caracteres).")
    .max(120, "O motivo do adendo deve ter no máximo 120 caracteres."),
  content: z
    .string()
    .trim()
    .min(3, "Informe o conteúdo do adendo (mínimo 3 caracteres).")
    .max(20000, "O conteúdo do adendo deve ter no máximo 20.000 caracteres."),
});

export const createAllergySchema = z.object({
  category: z.enum(ALLERGY_CATEGORIES, {
    errorMap: () => ({ message: "Categoria de alergia inválida." }),
  }),
  substance: z
    .string()
    .trim()
    .min(1, "Substância é obrigatória.")
    .max(255, "Substância deve ter no máximo 255 caracteres."),
  reaction: optionalNullableText(1000),
  severity: z.enum(ALLERGY_SEVERITIES, {
    errorMap: () => ({ message: "Gravidade da alergia inválida." }),
  }),
  status: z
    .enum(ALLERGY_STATUSES, {
      errorMap: () => ({ message: "Status da alergia inválido." }),
    })
    .optional()
    .default("ACTIVE"),
  verification: z
    .enum(ALLERGY_VERIFICATIONS, {
      errorMap: () => ({ message: "Verificação da alergia inválida." }),
    })
    .optional()
    .default("CONFIRMED"),
});

export const updateAllergySchema = z
  .object({
    category: z
      .enum(ALLERGY_CATEGORIES, {
        errorMap: () => ({ message: "Categoria de alergia inválida." }),
      })
      .optional(),
    substance: z
      .string()
      .trim()
      .min(1, "Substância é obrigatória.")
      .max(255, "Substância deve ter no máximo 255 caracteres.")
      .optional(),
    reaction: optionalNullableText(1000),
    severity: z
      .enum(ALLERGY_SEVERITIES, {
        errorMap: () => ({ message: "Gravidade da alergia inválida." }),
      })
      .optional(),
    status: z
      .enum(ALLERGY_STATUSES, {
        errorMap: () => ({ message: "Status da alergia inválido." }),
      })
      .optional(),
    verification: z
      .enum(ALLERGY_VERIFICATIONS, {
        errorMap: () => ({ message: "Verificação da alergia inválida." }),
      })
      .optional(),
  })
  .refine(
    (data) =>
      data.category !== undefined ||
      data.substance !== undefined ||
      data.reaction !== undefined ||
      data.severity !== undefined ||
      data.status !== undefined ||
      data.verification !== undefined,
    {
      message: "Informe ao menos um campo para atualização da alergia.",
    },
  );

export const patchAllergyBodySchema = z
  .object({
    id: z.string().uuid("Identificador da alergia inválido.").optional(),
    allergyId: z.string().uuid("Identificador da alergia inválido.").optional(),
    category: z.enum(ALLERGY_CATEGORIES).optional(),
    substance: z.string().trim().min(1).max(255).optional(),
    reaction: optionalNullableText(1000),
    severity: z.enum(ALLERGY_SEVERITIES).optional(),
    status: z.enum(ALLERGY_STATUSES).optional(),
    verification: z.enum(ALLERGY_VERIFICATIONS).optional(),
  })
  .refine((data) => data.id !== undefined || data.allergyId !== undefined, {
    path: ["id"],
    message: "Identificador da alergia é obrigatório.",
  });

export const createConditionSchema = z.object({
  cid10Code: optionalNullableClinicalCodeSchema,
  ciap2Code: optionalNullableClinicalCodeSchema,
  description: z
    .string()
    .trim()
    .min(2, "Descrição da condição clínica é obrigatória.")
    .max(500, "Descrição da condição clínica deve ter no máximo 500 caracteres."),
  clinicalStatus: z
    .enum(CONDITION_STATUSES, {
      errorMap: () => ({ message: "Status clínico inválido." }),
    })
    .optional()
    .default("ACTIVE"),
  onsetDate: z.preprocess(
    normalizeOptionalText,
    z
      .string()
      .regex(ISO_DATE_REGEX, "Data de início deve estar no formato AAAA-MM-DD.")
      .nullable()
      .optional(),
  ),
  notes: optionalNullableText(2000),
});

export const searchCodesQuerySchema = z.object({
  system: z.enum(["CID10", "CIAP2"], {
    errorMap: () => ({ message: "Sistema de codificação deve ser CID10 ou CIAP2." }),
  }),
  q: z
    .string()
    .trim()
    .max(100, "Termo de busca deve ter no máximo 100 caracteres.")
    .optional()
    .default(""),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export type VitalsInput = z.infer<typeof vitalsSchema>;

export type CreateClinicalRecordInput = z.input<typeof createClinicalRecordSchema>;
export type UpdateClinicalRecordInput = z.input<typeof updateClinicalRecordSchema>;
export type ListClinicalRecordsQueryInput = z.input<typeof listClinicalRecordsQuerySchema>;
export type CreateAddendumInput = z.input<typeof createAddendumSchema>;
export type CreateAllergyInput = z.input<typeof createAllergySchema>;
export type UpdateAllergyInput = z.input<typeof updateAllergySchema>;
export type CreateConditionInput = z.input<typeof createConditionSchema>;
export type SearchCodesQueryInput = z.input<typeof searchCodesQuerySchema>;
