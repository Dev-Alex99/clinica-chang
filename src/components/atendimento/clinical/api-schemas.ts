import { z } from "zod";
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SEVERITIES,
  ALLERGY_STATUSES,
  ALLERGY_VERIFICATIONS,
  ATTACHMENT_CATEGORIES,
  CLINICAL_DOCUMENT_TYPES,
  CLINICAL_RECORD_STATUSES,
  CLINICAL_TEMPLATE_CATEGORIES,
  CLINICAL_TEMPLATE_SCOPES,
  CONSENT_SIGNER_ROLES,
  ENCOUNTER_STATUSES,
} from "@/db/schema/enums";
import {
  CONTROLLED_LISTS,
  CONTROLLED_PRESCRIPTION_FORMS,
  controlledClassificationSchema,
} from "@/lib/catalogs/controlled-substances";
import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";
import { copyForwardProvenanceSchema, copyForwardSourceSchema } from "@/lib/clinical/copy-forward";
import { MEDICAL_FORM_KEYS } from "@/lib/clinical/specialty-form-key";
import { CONSENT_TERM_LIST_STATUSES } from "@/lib/consents/consent-term-status";
import { PRESCRIPTION_CATEGORIES } from "@/lib/documents/prescription-issuance-policy";
import { storedPrescriptionDurationSchema } from "@/lib/documents/prescription-posology";

/**
 * Zod schemas for the API responses the medical encounter workspace consumes.
 *
 * Every response is parsed with one of these before it reaches component state. When parsing
 * fails the caller shows `UNEXPECTED_RESPONSE_MESSAGE` and leaves its state untouched, so a
 * malformed payload is never half-hydrated. Extend these schemas instead of casting JSON.
 */

export const UNEXPECTED_RESPONSE_MESSAGE = "Resposta inesperada do servidor. Recarregue a página.";

/** Free-form JSON object, e.g. a favorite template's `content` or one of its entries. */
export const jsonObjectSchema = z.record(z.unknown());

// ---------------------------------------------------------------------------
// Prontuário (clinical records)
// ---------------------------------------------------------------------------

export const professionalDtoSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  councilType: z.string(),
  councilNumber: z.string(),
  councilUf: z.string(),
  signatureTitlePt: z.string(),
});

export const clinicalAddendumDtoSchema = z.object({
  id: z.string(),
  clinicalRecordId: z.string(),
  authorProfessionalId: z.string(),
  reason: z.string(),
  content: z.string(),
  contentHash: z.string(),
  createdAt: z.string(),
  author: professionalDtoSchema,
});

export const clinicalRecordDtoSchema = z.object({
  id: z.string(),
  encounterId: z.string(),
  patientId: z.string(),
  professionalId: z.string(),
  specialtyId: z.string(),
  subjective: z.string().nullable(),
  objective: z.string().nullable(),
  assessment: z.string().nullable(),
  plan: z.string().nullable(),
  primaryCid10Code: z.string().nullable(),
  secondaryCid10Codes: z.array(z.string()),
  ciap2Codes: z.array(z.string()),
  /** Read leniently: the draft keeps only its numeric vital signs (`vitalsFromSnapshot`). */
  vitalSigns: z.record(z.unknown()).nullable(),
  schemaVersion: z.string(),
  specialtyPayload: specialtyPayloadSchema,
  copyForward: copyForwardProvenanceSchema.nullish(),
  status: z.enum(CLINICAL_RECORD_STATUSES),
  signedAt: z.string().nullable(),
  contentHash: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  specialtyCode: z.string(),
  specialtyNamePt: z.string(),
  professional: professionalDtoSchema,
  addendums: z.array(clinicalAddendumDtoSchema),
});

export const clinicalRecordListResponseSchema = z.object({
  data: z.array(clinicalRecordDtoSchema),
});

export const clinicalRecordResponseSchema = z.object({
  data: clinicalRecordDtoSchema,
});

/** `GET /clinical-records/:id/copy-forward-source`: `null` when the patient has no signed consultation. */
export const copyForwardSourceResponseSchema = z.object({
  data: copyForwardSourceSchema.nullable(),
});

/** `POST /clinical-records/:id/convert-form`: the old form's fields, as appended to the Objetivo. */
export const formConversionResponseSchema = clinicalRecordResponseSchema.extend({
  preservedText: z.string().nullable(),
});

/** 422 for a draft whose payload is not its encounter's clinical form (saved before ticket 06). */
export const specialtyFormMismatchResponseSchema = z.object({
  error: z.object({ code: z.literal("SPECIALTY_FORM_MISMATCH"), message: z.string().min(1) }),
});

// ---------------------------------------------------------------------------
// Clinical documents
// ---------------------------------------------------------------------------

export const prescriptionItemDtoSchema = z.object({
  medication: z.string(),
  catalogId: z.string().optional(),
  controlled: controlledClassificationSchema.nullable().optional(),
  dosage: z.string().optional(),
  pharmaceuticalForm: z.string().optional(),
  usageType: z.enum(["USO_INTERNO", "USO_EXTERNO"]).optional(),
  /** A listed route (spec 03, D9) or the free text of an earlier prescription. */
  route: z.string().optional(),
  quantity: z.string().optional(),
  frequency: z.string().optional(),
  duration: storedPrescriptionDurationSchema,
  instructions: z.string().optional(),
  addToActiveMedications: z.boolean().optional(),
});

export const clinicalDocumentPayloadDtoSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().optional(),
  body: z.string(),
  releasedForReception: z.boolean(),
  prescriptionCategory: z.enum(PRESCRIPTION_CATEGORIES).optional(),
  continuousUse: z.boolean().optional(),
  certificateKind: z.string().optional(),
  cid10Code: z.string().optional(),
  includeCid10: z.boolean().optional(),
  daysOff: z.number().optional(),
  startDate: z.string().optional(),
  purpose: z.string().optional(),
  targetSpecialty: z.string().optional(),
  destination: z.string().optional(),
  examTitle: z.string().optional(),
  clinicalIndication: z.string().optional(),
  requestingPhysician: z.string().optional(),
  technique: z.string().optional(),
  findings: z.union([z.string(), z.array(z.string())]).optional(),
  impression: z.string().optional(),
  items: z.array(prescriptionItemDtoSchema).optional(),
  exams: z.array(z.string()).optional(),
  attendanceDate: z.string().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  observations: z.string().optional(),
});

export const clinicalDocumentDtoSchema = z.object({
  id: z.string(),
  encounterId: z.string(),
  patientId: z.string(),
  professionalId: z.string(),
  documentType: z.enum(CLINICAL_DOCUMENT_TYPES),
  verificationCode: z.string(),
  releasedForReception: z.boolean(),
  pdfSha256: z.string().nullable(),
  issuedAt: z.string(),
  revokedAt: z.string().nullable(),
  revocationReason: z.string().nullable(),
  payload: clinicalDocumentPayloadDtoSchema,
});

/** One alert of the prescription safety engine, as the server evaluated it. */
export const prescriptionSafetyAlertDtoSchema = z.object({
  id: z.string(),
  kind: z.string(),
  severity: z.enum(["CRITICAL", "WARNING"]),
  medicationName: z.string(),
  conflictingWith: z.string(),
  titlePt: z.string(),
  messagePt: z.string(),
});

export type PrescriptionSafetyAlertDto = z.infer<typeof prescriptionSafetyAlertDtoSchema>;

/** 422 body of `POST /api/v1/documents` when CRITICAL alerts need a justified override. */
export const prescriptionSafetyAckRequiredResponseSchema = z.object({
  error: z.object({
    code: z.literal("PRESCRIPTION_SAFETY_ACK_REQUIRED"),
    message: z.string(),
    alerts: z.array(prescriptionSafetyAlertDtoSchema),
  }),
});

/** 422 body of `POST /api/v1/documents` when the system cannot print a controlled medication. */
export const controlledPrescriptionFormRequiredResponseSchema = z.object({
  error: z.object({
    code: z.literal("CONTROLLED_PRESCRIPTION_FORM_REQUIRED"),
    message: z.string(),
    blockedItems: z.array(
      z.object({
        itemIndex: z.number().int(),
        medication: z.string(),
        list: z.enum(CONTROLLED_LISTS),
        requiredForm: z.enum(CONTROLLED_PRESCRIPTION_FORMS),
      }),
    ),
  }),
});

export type ControlledPrescriptionBlockDto = z.infer<
  typeof controlledPrescriptionFormRequiredResponseSchema
>["error"];

export const clinicalDocumentListResponseSchema = z.object({
  data: z.array(clinicalDocumentDtoSchema),
});

export const documentShareLinkResponseSchema = z.object({
  data: z.object({
    path: z.string(),
    expiresAt: z.string(),
  }),
});

// ---------------------------------------------------------------------------
// Attachments (ultrasound images)
// ---------------------------------------------------------------------------

/** `GET /api/v1/attachments?encounterId=…`: the encounter's files, as `AttachmentDto`. */
export const attachmentListResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      patientId: z.string(),
      encounterId: z.string().nullable(),
      clinicalRecordId: z.string().nullable(),
      category: z.enum(ATTACHMENT_CATEGORIES),
      fileName: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number(),
      sha256Checksum: z.string(),
      createdAt: z.string(),
    }),
  ),
});

// ---------------------------------------------------------------------------
// Favorite templates
// ---------------------------------------------------------------------------

/** A template as listed: `content` is `null` when the stored row no longer fits its category. */
export const clinicalTemplateDtoSchema = z.object({
  id: z.string(),
  professionalId: z.string(),
  category: z.enum(CLINICAL_TEMPLATE_CATEGORIES),
  scope: z.enum(CLINICAL_TEMPLATE_SCOPES),
  title: z.string(),
  trigger: z.string().nullable(),
  compatible: z.boolean(),
  content: jsonObjectSchema.nullable(),
  isOwn: z.boolean(),
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const clinicalTemplateResponseSchema = z.object({ data: clinicalTemplateDtoSchema });

export const clinicalTemplateListResponseSchema = z.object({
  data: z.array(clinicalTemplateDtoSchema),
});

// ---------------------------------------------------------------------------
// TCLE (consent terms)
// ---------------------------------------------------------------------------

export const consentTermDtoSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  encounterId: z.string().nullable(),
  templateKey: z.string(),
  title: z.string(),
  status: z.enum(CONSENT_TERM_LIST_STATUSES),
  signerName: z.string().nullable(),
  signerRole: z.enum(CONSENT_SIGNER_ROLES).nullable(),
  signerIdentityVerified: z.boolean().nullable(),
  expiresAt: z.string(),
  signedAt: z.string().nullable(),
  createdAt: z.string(),
  /** A newer term replaces this blocked one, so it no longer offers "Gerar novo link". */
  isSuperseded: z.boolean(),
});

export const consentTermListResponseSchema = z.object({
  data: z.array(consentTermDtoSchema),
});

export const createdConsentTermResponseSchema = z.object({
  data: z.object({
    path: z.string(),
    consent: consentTermDtoSchema,
  }),
});

// ---------------------------------------------------------------------------
// Encounter (atendimento) transition and clinic catalog
// ---------------------------------------------------------------------------

/** The encounter's `formKey`: the clinical form configured for its specialty. */
export const encounterFormKeySchema = z.enum(MEDICAL_FORM_KEYS);

export const encounterTransitionResponseSchema = z.object({
  data: z.object({
    status: z.enum(ENCOUNTER_STATUSES),
    version: z.number().int().positive(),
  }),
});

export const catalogSpecialtiesResponseSchema = z.object({
  data: z.object({
    specialties: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        namePt: z.string(),
      }),
    ),
  }),
});

// ---------------------------------------------------------------------------
// Allergies
// ---------------------------------------------------------------------------

export const patientAllergyDtoSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  category: z.enum(ALLERGY_CATEGORIES),
  substance: z.string(),
  reaction: z.string().nullable(),
  severity: z.enum(ALLERGY_SEVERITIES),
  status: z.enum(ALLERGY_STATUSES),
  verification: z.enum(ALLERGY_VERIFICATIONS),
  recordedAt: z.string(),
  updatedAt: z.string(),
});

/** A pending allergy the patient declared (e.g. in pre-registration); not verified yet. */
export const patientAllergyReportDtoSchema = z.object({
  id: z.string(),
  reportedText: z.string(),
  reportedAt: z.string(),
});

export const patientAllergyListResponseSchema = z.object({
  data: z.array(patientAllergyDtoSchema),
  patientReported: z.array(patientAllergyReportDtoSchema),
});

export type ProfessionalDto = z.infer<typeof professionalDtoSchema>;
export type ClinicalAddendumDto = z.infer<typeof clinicalAddendumDtoSchema>;
export type ClinicalRecordDto = z.infer<typeof clinicalRecordDtoSchema>;
export type PrescriptionItemDto = z.infer<typeof prescriptionItemDtoSchema>;
export type ClinicalDocumentPayloadDto = z.infer<typeof clinicalDocumentPayloadDtoSchema>;
export type ClinicalDocumentDto = z.infer<typeof clinicalDocumentDtoSchema>;
export type ClinicalTemplateListItemDto = z.infer<typeof clinicalTemplateDtoSchema>;
/** A template whose content fits its category, the only kind a form may apply. */
export type ClinicalTemplateDto = ClinicalTemplateListItemDto & {
  readonly content: Record<string, unknown>;
};
export type ConsentTermDto = z.infer<typeof consentTermDtoSchema>;
export type CatalogSpecialtyOption = z.infer<
  typeof catalogSpecialtiesResponseSchema
>["data"]["specialties"][number];
export type PatientAllergyDto = z.infer<typeof patientAllergyDtoSchema>;
export type PatientAllergyReportDto = z.infer<typeof patientAllergyReportDtoSchema>;
