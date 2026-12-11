import { z } from "zod";
import { CLINICAL_DOCUMENT_TYPES } from "@/db/schema/enums";
import { controlledClassificationSchema } from "@/lib/catalogs/controlled-substances";
import {
  PRESCRIPTION_CATEGORIES,
  prescriptionSafetyOverrideSchema,
  prescriptionSafetyReviewSchema,
} from "./prescription-issuance-policy";
import {
  prescriptionDurationSchema,
  prescriptionRouteSchema,
  storedPrescriptionDurationSchema,
} from "./prescription-posology";

/** Zod boundaries of the clinical document service (request bodies and stored payloads). */

const prescriptionCategorySchema = z.enum(PRESCRIPTION_CATEGORIES);
const prescriptionUsageTypeSchema = z.enum(["USO_INTERNO", "USO_EXTERNO"]);
const medicalCertificateKindSchema = z.enum([
  "AFASTAMENTO",
  "COMPARECIMENTO",
  "ACOMPANHAMENTO",
  "SAUDE",
]);

const prescriptionItemSchema = z.object({
  medication: z.string().trim().min(1).max(200),
  /** Set when picked from the catalog; honoured only while the text still matches it. */
  catalogId: z.string().trim().min(1).max(120).optional(),
  dosage: z.string().trim().max(120).optional(),
  pharmaceuticalForm: z.string().trim().max(120).optional(),
  usageType: prescriptionUsageTypeSchema.optional(),
  route: prescriptionRouteSchema.optional(),
  quantity: z.string().trim().max(80).optional(),
  frequency: z.string().trim().max(120).optional(),
  duration: prescriptionDurationSchema.optional(),
  instructions: z.string().trim().max(500).optional(),
  /** Spec 03, D9: whether issuing adds the item to the patient's medications in use. */
  addToActiveMedications: z.boolean().optional(),
});

/**
 * As stored: the server adds the Portaria 344 classification snapshot to every item. Earlier
 * prescriptions keep a free-text route and duration, so both read back leniently.
 */
const persistedPrescriptionItemSchema = prescriptionItemSchema.extend({
  route: z.string().trim().max(100).optional(),
  duration: storedPrescriptionDurationSchema,
  controlled: controlledClassificationSchema.nullable().optional(),
});

const findingsSchema = z.union([
  z.string().trim().min(1).max(10_000),
  z.array(z.string().trim().min(1).max(2000)).min(1).max(100),
]);

export const persistedDocumentPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().trim().min(1).max(160).optional(),
  body: z.string().trim().max(20_000).default(""),
  releasedForReception: z.boolean().default(false),
  prescriptionCategory: prescriptionCategorySchema.optional(),
  continuousUse: z.boolean().optional(),
  certificateKind: medicalCertificateKindSchema.optional(),
  companionName: z.string().trim().min(1).max(200).optional(),
  companionCpf: z.string().trim().min(1).max(20).optional(),
  requesterName: z.string().trim().min(1).max(200).optional(),
  followUpPeriod: z.string().trim().min(1).max(200).optional(),
  examDate: z.string().trim().min(1).max(20).optional(),
  equipment: z.string().trim().min(1).max(200).optional(),
  cid10Code: z.string().trim().min(1).max(10).optional(),
  includeCid10: z.boolean().optional(),
  daysOff: z.number().int().min(1).max(365).optional(),
  startDate: z.string().trim().min(1).max(20).optional(),
  purpose: z.string().trim().min(1).max(300).optional(),
  targetSpecialty: z.string().trim().min(1).max(160).optional(),
  destination: z.string().trim().min(1).max(200).optional(),
  examTitle: z.string().trim().min(1).max(200).optional(),
  clinicalIndication: z.string().trim().min(1).max(2000).optional(),
  requestingPhysician: z.string().trim().min(1).max(200).optional(),
  technique: z.string().trim().min(1).max(2000).optional(),
  findings: findingsSchema.optional(),
  impression: z.string().trim().min(1).max(5000).optional(),
  items: z.array(persistedPrescriptionItemSchema).max(50).optional(),
  exams: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  attendanceDate: z.string().trim().min(1).max(20).optional(),
  startTime: z.string().trim().min(1).max(20).optional(),
  endTime: z.string().trim().min(1).max(20).optional(),
  observations: z.string().trim().max(4000).optional(),
  safetyReview: prescriptionSafetyReviewSchema.optional(),
});

export type PersistedDocumentPayload = z.infer<typeof persistedDocumentPayloadSchema>;

export const createClinicalDocumentSchema = z
  .object({
    encounterId: z.string().uuid("ID de atendimento inválido."),
    patientId: z.string().uuid("ID de paciente inválido.").optional(),
    documentType: z.enum(CLINICAL_DOCUMENT_TYPES),
    title: z.string().trim().min(1).max(160).optional(),
    body: z.string().trim().max(20_000).optional().default(""),
    releasedForReception: z.boolean().optional().default(false),
    prescriptionCategory: prescriptionCategorySchema.optional(),
    continuousUse: z.boolean().optional(),
    certificateKind: medicalCertificateKindSchema.optional(),
    companionName: z.string().trim().min(1).max(200).optional(),
    companionCpf: z.string().trim().min(1).max(20).optional(),
    requesterName: z.string().trim().min(1).max(200).optional(),
    followUpPeriod: z.string().trim().min(1).max(200).optional(),
    examDate: z.string().trim().min(1).max(20).optional(),
    equipment: z.string().trim().min(1).max(200).optional(),
    cid10Code: z.string().trim().max(10).optional(),
    includeCid10: z.boolean().optional(),
    daysOff: z.number().int().min(1).max(365).optional(),
    startDate: z.string().trim().min(1).max(20).optional(),
    purpose: z.string().trim().min(1).max(300).optional(),
    targetSpecialty: z.string().trim().min(1).max(160).optional(),
    destination: z.string().trim().min(1).max(200).optional(),
    examTitle: z.string().trim().min(1).max(200).optional(),
    clinicalIndication: z.string().trim().min(1).max(2000).optional(),
    requestingPhysician: z.string().trim().min(1).max(200).optional(),
    technique: z.string().trim().min(1).max(2000).optional(),
    findings: findingsSchema.optional(),
    impression: z.string().trim().min(1).max(5000).optional(),
    items: z.array(prescriptionItemSchema).max(50).optional(),
    exams: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
    attendanceDate: z.string().trim().min(1).max(20).optional(),
    startTime: z.string().trim().min(1).max(20).optional(),
    endTime: z.string().trim().min(1).max(20).optional(),
    observations: z.string().trim().max(4000).optional(),
    safetyOverride: prescriptionSafetyOverrideSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const hasBody = data.body.trim().length > 0;
    const hasPrescriptionItems =
      data.documentType === "PRESCRIPTION" &&
      data.items !== undefined &&
      data.items.length > 0;
    const hasExams =
      data.documentType === "EXAM_REQUEST" &&
      data.exams !== undefined &&
      data.exams.length > 0;
    const hasUltrasoundStructured =
      data.documentType === "ULTRASOUND_REPORT" &&
      (data.findings !== undefined ||
        (data.impression !== undefined && data.impression.trim().length > 0));

    if (!hasBody && !hasPrescriptionItems && !hasExams && !hasUltrasoundStructured) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["body"],
        message: "O conteúdo do documento é obrigatório.",
      });
    }

    const hasCid10Input =
      data.includeCid10 === true ||
      (data.cid10Code !== undefined && data.cid10Code.trim().length > 0);

    // CFP Res. 06/2019 Art. 9º §2º: Declaração psicológica NEVER includes CID-10 or diagnosis
    if (data.documentType === "PSYCHOLOGY_DECLARATION" && hasCid10Input) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["includeCid10"],
        message:
          "É vedada a inclusão de CID-10 ou diagnóstico em Declaração Psicológica (Resolução CFP nº 06/2019, Art. 9º, §2º).",
      });
      return;
    }

    // CFM Res. 2.381/2024 Art. 4º: Declaração de Comparecimento NEVER includes CID-10
    if (
      data.documentType === "MEDICAL_CERTIFICATE" &&
      data.certificateKind === "COMPARECIMENTO" &&
      hasCid10Input
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["includeCid10"],
        message:
          "É vedada a inclusão de CID-10 em Declaração de Comparecimento (Resolução CFM nº 2.381/2024, Art. 4º).",
      });
      return;
    }

    // CFM Res. 2.381/2024: includeCid10=true requires an explicit non-empty cid10Code
    if (
      data.includeCid10 === true &&
      (data.cid10Code === undefined || data.cid10Code.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cid10Code"],
        message:
          "Informe o código CID-10 quando a inclusão estiver autorizada pelo paciente (Resolução CFM nº 2.381/2024).",
      });
    }
  });

export type CreateClinicalDocumentInput = z.input<typeof createClinicalDocumentSchema>;

/**
 * `POST /api/v1/documents/prescriptions` (spec 03, D9): every item of the consultation at
 * once; the server splits them into one prescription per printed form.
 */
export const issuePrescriptionsSchema = z
  .object({
    encounterId: z.string().uuid("ID de atendimento inválido."),
    patientId: z.string().uuid("ID de paciente inválido.").optional(),
    /** The doctor's own title, printed on every prescription but the RCE (which has its own). */
    title: z.string().trim().min(1).max(160).optional(),
    body: z.string().trim().max(20_000).optional().default(""),
    releasedForReception: z.boolean().optional().default(false),
    /** RDC 471/2021: the antimicrobial prescription is for continuous use (90-day validity). */
    continuousUse: z.boolean().optional(),
    /** The other medications include an antimicrobial the catalog does not know. */
    markAsAntimicrobial: z.boolean().optional(),
    items: z.array(prescriptionItemSchema).max(50).optional().default([]),
    safetyOverride: prescriptionSafetyOverrideSchema.optional(),
  })
  .refine((data) => data.items.length > 0 || data.body.length > 0, {
    path: ["items"],
    message: "Adicione ao menos um medicamento ou as orientações da receita.",
  });

export type IssuePrescriptionsInput = z.input<typeof issuePrescriptionsSchema>;

export const listClinicalDocumentsFilterSchema = z.object({
  patientId: z.string().uuid("ID de paciente inválido.").optional(),
  encounterId: z.string().uuid("ID de atendimento inválido.").optional(),
});

export type ListClinicalDocumentsFilter = z.input<typeof listClinicalDocumentsFilterSchema>;

export const documentIdParamSchema = z.string().uuid("ID de documento inválido.");

export const revokeClinicalDocumentSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Informe o motivo da anulação (mínimo de 3 caracteres).")
    .max(500, "O motivo da anulação deve ter no máximo 500 caracteres."),
});

export type RevokeClinicalDocumentInput = z.input<typeof revokeClinicalDocumentSchema>;
