import { z } from "zod";
import type { SpecialtyPayload } from "./clinical-schemas";
import type { MedicalFormKey } from "./specialty-form-key";
import { isVersionedPayload, versionedPayloadContent } from "./versioned-payload";

/**
 * Copy-forward by section (spec 03, D7): what may be copied from the patient's last signed
 * consultation, its provenance on the prontuário, and the shape of the source the API returns.
 * Shared by the service and the workspace.
 */

export const SOAP_COPY_FORWARD_SECTIONS = [
  "subjective",
  "objective",
  "assessment",
  "plan",
] as const;
export const SPECIALTY_COPY_FORWARD_SECTION_KEYS = [
  "physicalExam",
  "triggers",
  "immunotherapyProtocol",
  "anaphylaxisActionPlan",
  "examType",
  "equipment",
  "probe",
] as const;
export const COPY_FORWARD_SECTION_KEYS = [
  ...SOAP_COPY_FORWARD_SECTIONS,
  ...SPECIALTY_COPY_FORWARD_SECTION_KEYS,
] as const;

export type SoapCopyForwardSection = (typeof SOAP_COPY_FORWARD_SECTIONS)[number];
export type SpecialtyCopyForwardSection = (typeof SPECIALTY_COPY_FORWARD_SECTION_KEYS)[number];
export type CopyForwardSectionKey = (typeof COPY_FORWARD_SECTION_KEYS)[number];

/**
 * The specialty sections each clinical form lets the doctor copy, declared as data beside the
 * forms. USG findings, conclusions and the next immunotherapy dose are never copied.
 */
export const SPECIALTY_COPY_FORWARD_SECTIONS: Readonly<
  Record<MedicalFormKey, readonly SpecialtyCopyForwardSection[]>
> = {
  CLINICA_GERAL: ["physicalExam"],
  // Courses and the anaphylaxis plan document replace the v1 protocol and plan (spec 04, D7): the
  // `immunotherapyProtocol` and `anaphylaxisActionPlan` keys stay so provenance of v1 drafts parses.
  ALERGOLOGIA: ["triggers"],
  // The USG report (v2) is chosen per exam from its definition: only the equipment, which does not
  // depend on the exam, is copied (review N30). The `examType` and `probe` keys stay so provenance
  // of v1 drafts still parses.
  ULTRASSONOGRAFIA: ["equipment"],
  GINECOLOGIA_OBSTETRICIA: ["physicalExam"],
  PEDIATRIA: ["physicalExam"],
};

export const COPY_FORWARD_SECTION_LABELS: Readonly<Record<CopyForwardSectionKey, string>> = {
  subjective: "S — Subjetivo",
  objective: "O — Objetivo",
  assessment: "A — Avaliação",
  plan: "P — Plano Terapêutico",
  physicalExam: "Exame Físico Detalhado",
  triggers: "Gatilhos Identificados",
  immunotherapyProtocol: "Protocolo de Imunoterapia",
  anaphylaxisActionPlan: "Plano de Ação de Anafilaxia",
  examType: "Tipo de Exame",
  equipment: "Equipamento",
  probe: "Sonda / Transdutor",
};

/** The sections a form may copy: S, O (without vital signs), A (with its CID), P and the form's own. */
export function copyForwardSectionsFor(formKey: MedicalFormKey): readonly CopyForwardSectionKey[] {
  return [...SOAP_COPY_FORWARD_SECTIONS, ...SPECIALTY_COPY_FORWARD_SECTIONS[formKey]];
}

export const copiedAssessmentSchema = z.object({
  text: z.string().nullable(),
  primaryCid10Code: z.string().nullable(),
  secondaryCid10Codes: z.array(z.string()),
});

/** An immunotherapy protocol without its `nextDoseDate`, which is never copied. */
const copiedImmunotherapyProtocolSchema = z.object({
  vaccineName: z.string(),
  dose: z.string(),
  batch: z.string().nullable().optional(),
  observationMinutes: z.number().nullable().optional(),
});

/** The specialty sections of a payload; parsing drops every other field (findings, next dose). */
const specialtySectionsSchema = z.object({
  physicalExam: z.string().nullable().optional(),
  triggers: z.array(z.string()).optional(),
  immunotherapyProtocol: copiedImmunotherapyProtocolSchema.nullable().optional(),
  anaphylaxisActionPlan: z.string().nullable().optional(),
  examType: z.string().optional(),
  equipment: z.string().nullable().optional(),
  probe: z.string().nullable().optional(),
});

/** The content of each copyable section of a source prontuário; absent when it is empty. */
export const copyForwardSectionsSchema = specialtySectionsSchema.extend({
  subjective: z.string().optional(),
  objective: z.string().optional(),
  assessment: copiedAssessmentSchema.optional(),
  plan: z.string().optional(),
});

export type CopiedAssessment = z.infer<typeof copiedAssessmentSchema>;
export type CopyForwardSections = z.infer<typeof copyForwardSectionsSchema>;
export type SpecialtySections = z.infer<typeof specialtySectionsSchema>;

/** `GET /api/v1/clinical-records/:id/copy-forward-source` (`data`, or `null` with no source). */
export const copyForwardSourceSchema = z.object({
  sourceRecordId: z.string().uuid(),
  signedAt: z.string().datetime({ offset: true }),
  /** The author of the source: copying from a colleague is allowed and shown. */
  professionalName: z.string(),
  specialtyNamePt: z.string(),
  sections: copyForwardSectionsSchema,
});
export type CopyForwardSource = z.infer<typeof copyForwardSourceSchema>;

export const copyForwardSectionProvenanceSchema = z.object({
  key: z.enum(COPY_FORWARD_SECTION_KEYS),
  copiedAt: z.string().datetime({ offset: true }),
  editedAfterCopy: z.boolean(),
});

/** `clinical_records.copy_forward`: which sections came from which signed prontuário. */
export const copyForwardProvenanceSchema = z.object({
  sourceRecordId: z.string().uuid("Prontuário de origem inválido."),
  sections: z
    .array(copyForwardSectionProvenanceSchema)
    .min(1)
    .max(COPY_FORWARD_SECTION_KEYS.length)
    .refine(
      (sections) => new Set(sections.map((section) => section.key)).size === sections.length,
      {
        message: "Seção copiada repetida.",
      },
    ),
});
export type CopyForwardSectionProvenance = z.infer<typeof copyForwardSectionProvenanceSchema>;
export type CopyForwardProvenance = z.infer<typeof copyForwardProvenanceSchema>;

/** Whether a section value holds anything worth copying (or overwriting). */
export function isCopyForwardValueEmpty(
  value: CopyForwardSections[CopyForwardSectionKey],
): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value === "string") {
    return value.trim().length === 0;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  if ("text" in value && "secondaryCid10Codes" in value) {
    return (
      (value.text ?? "").trim().length === 0 &&
      value.primaryCid10Code === null &&
      value.secondaryCid10Codes.length === 0
    );
  }
  return false;
}

/**
 * The specialty sections a payload holds (any form; callers keep the ones they declare): the
 * fields of a v1 payload, what a later version offers to copy (a form-engine payload only its
 * `text` fields marked `copyForward`, never its measurements).
 */
export function specialtySectionsOf(payload: SpecialtyPayload): SpecialtySections {
  const parsed = specialtySectionsSchema.safeParse(
    isVersionedPayload(payload) ? versionedPayloadContent(payload).copyForwardValues() : payload,
  );
  return parsed.success ? parsed.data : {};
}

/** The payload with one specialty section replaced (inside `values` on the form engine), still unvalidated. */
export function payloadWithSpecialtySection(
  payload: SpecialtyPayload,
  key: SpecialtyCopyForwardSection,
  value: unknown,
): Record<string, unknown> {
  return isVersionedPayload(payload)
    ? { ...payload, values: { ...payload.values, [key]: value } }
    : { ...payload, [key]: value };
}

interface CopyableRecordContent {
  readonly subjective: string | null;
  readonly objective: string | null;
  readonly assessment: string | null;
  readonly plan: string | null;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
}

/**
 * The non-empty copyable sections of a signed prontuário for a target form. Specialty sections
 * come only from a source of the same form. Vital signs and USG findings are never part of it.
 */
export function extractCopyForwardSections(
  record: CopyableRecordContent,
  sourcePayload: SpecialtyPayload | null,
  targetFormKey: MedicalFormKey,
): CopyForwardSections {
  const candidates: CopyForwardSections = {
    subjective: record.subjective ?? undefined,
    objective: record.objective ?? undefined,
    assessment: {
      text: record.assessment,
      primaryCid10Code: record.primaryCid10Code,
      secondaryCid10Codes: [...record.secondaryCid10Codes],
    },
    plan: record.plan ?? undefined,
    ...(sourcePayload !== null && sourcePayload.specialty === targetFormKey
      ? specialtySectionsOf(sourcePayload)
      : {}),
  };
  const sections: CopyForwardSections = {};
  for (const key of copyForwardSectionsFor(targetFormKey)) {
    if (!isCopyForwardValueEmpty(candidates[key])) {
      Object.assign(sections, { [key]: candidates[key] });
    }
  }
  return copyForwardSectionsSchema.parse(sections);
}
