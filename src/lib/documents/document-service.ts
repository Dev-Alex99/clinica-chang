import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  clinicSettings,
  clinicalDocuments,
  documentShareLinks,
  encounters,
  examOrders,
  patients,
  professionals,
  users,
} from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import { CLINICAL_DOCUMENT_TYPES } from "@/db/schema/enums";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { Resource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicProfile } from "@/lib/env";
import type { ClinicProfile } from "@/lib/env";
import { renderClinicalDocumentPdfBytes, resolveDocumentTitlePt } from "./pdf-renderer";

const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

const prescriptionCategorySchema = z.enum(["SIMPLE", "ANTIMICROBIAL"]);
const prescriptionUsageTypeSchema = z.enum(["USO_INTERNO", "USO_EXTERNO"]);
const medicalCertificateKindSchema = z.enum([
  "AFASTAMENTO",
  "COMPARECIMENTO",
  "ACOMPANHAMENTO",
  "SAUDE",
]);

const prescriptionItemSchema = z.object({
  medication: z.string().trim().min(1).max(200),
  dosage: z.string().trim().max(120).optional(),
  pharmaceuticalForm: z.string().trim().max(120).optional(),
  usageType: prescriptionUsageTypeSchema.optional(),
  route: z.string().trim().max(100).optional(),
  quantity: z.string().trim().max(80).optional(),
  frequency: z.string().trim().max(120).optional(),
  duration: z.string().trim().max(120).optional(),
  instructions: z.string().trim().max(500).optional(),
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
  items: z.array(prescriptionItemSchema).max(50).optional(),
  exams: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  attendanceDate: z.string().trim().min(1).max(20).optional(),
  startTime: z.string().trim().min(1).max(20).optional(),
  endTime: z.string().trim().min(1).max(20).optional(),
  observations: z.string().trim().max(4000).optional(),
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

export class ClinicalDocumentNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CLINICAL_DOCUMENT_NOT_FOUND" as const;
  public readonly documentId: string;
  public readonly userMessagePtBr = "Documento clínico não encontrado.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} not found`);
    this.name = "ClinicalDocumentNotFoundError";
    this.documentId = documentId;
  }
}

export class DocumentRevokedError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code = "DOCUMENT_REVOKED" as const;
  public readonly documentId: string;
  public readonly userMessagePtBr =
    "Este documento foi anulado e não pode mais ser impresso.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} has been revoked`);
    this.name = "DocumentRevokedError";
    this.documentId = documentId;
  }
}

export class DocumentEncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr = "Atendimento não encontrado.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "DocumentEncounterNotFoundError";
    this.encounterId = encounterId;
  }
}

export class DocumentPatientMismatchError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "PATIENT_ENCOUNTER_MISMATCH" as const;
  public readonly userMessagePtBr =
    "O paciente informado não corresponde ao atendimento selecionado.";

  constructor() {
    super("Provided patientId does not match encounter.patientId");
    this.name = "DocumentPatientMismatchError";
  }
}

export interface ClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly documentType: ClinicalDocumentType;
  readonly verificationCode: string;
  readonly releasedForReception: boolean;
  readonly pdfSha256: string | null;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
  readonly payload: PersistedDocumentPayload;
}

export interface ReceptionClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly documentType: ClinicalDocumentType;
  readonly title: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly releasedForReception: true;
  readonly professionalName: string;
}

export type ClinicalDocumentListItem =
  | ClinicalDocumentSummary
  | ReceptionClinicalDocumentSummary;

export interface RenderedClinicalDocumentPdf {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly mimeType: "application/pdf";
  readonly verificationCode: string;
  readonly sha256: string;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/** RBAC resources that guard clinical documents; each is also an audit resource type. */
export type DocumentResource = Extract<
  Resource,
  "medical_documents" | "psychology_documents" | "ultrasound_reports"
>;

/**
 * Maps a `clinical_documents.document_type` to its corresponding RBAC resource
 * defined in `src/lib/auth/rbac.ts`.
 */
export function resolveDocumentResource(documentType: ClinicalDocumentType): DocumentResource {
  switch (documentType) {
    case "PSYCHOLOGY_DECLARATION":
      return "psychology_documents";
    case "ULTRASOUND_REPORT":
      return "ultrasound_reports";
    case "PRESCRIPTION":
    case "MEDICAL_CERTIFICATE":
    case "REFERRAL":
    case "EXAM_REQUEST":
      return "medical_documents";
  }
}

function generateVerificationCode(): string {
  const hex = randomBytes(6).toString("hex").toUpperCase();
  return `CC-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function buildSafePdfFileName(
  documentType: ClinicalDocumentType,
  verificationCode: string,
): string {
  const slug = documentType.toLowerCase().replace(/[^a-z0-9_]/g, "");
  const code = verificationCode.replace(/[^A-Z0-9-]/g, "");
  return `clinica-chang-${slug}-${code}.pdf`;
}

async function recordAccessDenied(
  db: AppDatabase,
  actor: AuthActor,
  resourceType: AuditResourceType,
  resourceId: string | null,
  patientId: string | null,
  clientMeta: RequestClientMetadata,
  reason: string,
): Promise<void> {
  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "ACCESS_DENIED",
    resourceType,
    resourceId,
    patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: { reason },
  });
}

function parsePersistedPayload(raw: Record<string, unknown>): PersistedDocumentPayload {
  return persistedDocumentPayloadSchema.parse(raw);
}

/**
 * Loads live clinic profile settings from `clinic_settings` (`id = 'default'`)
 * and merges non-empty fields over `getClinicProfile()` env defaults so edits
 * in `/admin` immediately appear in every generated PDF.
 */
async function resolveEffectiveClinicProfile(dbOrTx: DbOrTx): Promise<ClinicProfile> {
  const defaults = getClinicProfile();
  const [settings] = await dbOrTx
    .select()
    .from(clinicSettings)
    .where(eq(clinicSettings.id, "default"))
    .limit(1);

  if (settings === undefined) {
    return defaults;
  }

  const pickRequired = (value: string | null | undefined, fallback: string): string => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const pickOptional = (
    value: string | null | undefined,
    fallback: string | undefined,
  ): string | undefined => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const phone = pickOptional(settings.phone, defaults.phone);
  const email = pickOptional(settings.email, defaults.email);
  const cnes = pickOptional(settings.cnes, defaults.cnes);

  return {
    name: pickRequired(settings.clinicName, defaults.name),
    address: pickRequired(settings.address, defaults.address),
    city: pickRequired(settings.city, defaults.city),
    cnpj: pickRequired(settings.cnpj, defaults.cnpj),
    ...(phone !== undefined ? { phone } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(cnes !== undefined ? { cnes } : {}),
  };
}

/**
 * Lists clinical documents filtered by optional `patientId` and/or `encounterId`.
 *
 * RBAC:
 * - `DOCTOR` (active CRM): reads medical documents only (never `PSYCHOLOGY_DECLARATION`).
 * - `PSYCHOLOGIST` (active CRP): reads own `PSYCHOLOGY_DECLARATION` documents only.
 * - `SECRETARY` (non-clinical): reads ONLY non-psychology documents explicitly marked
 *   `releasedForReception: true` and not revoked, projecting ONLY safe metadata (never
 *   clinical `body` or `payload`).
 * - `ADMIN` (without clinical/secretary role): denied (403 + `ACCESS_DENIED` audit log).
 */
export async function listClinicalDocuments(
  actor: AuthActor,
  filters: ListClinicalDocumentsFilter,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly ClinicalDocumentListItem[]> {
  const parsedFilters = listClinicalDocumentsFilterSchema.parse(filters);

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isSecretary = hasRole(actor, "SECRETARY");

  if (!isDoctor && !isPsychologist && !isSecretary) {
    await recordAccessDenied(
      db,
      actor,
      "clinical_documents",
      null,
      parsedFilters.patientId ?? null,
      clientMeta,
      "Only authorized clinical professionals or reception staff may list clinical documents",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "read",
      userMessagePtBr:
        "Acesso negado: apenas profissionais de saúde ou recepção autorizada podem listar documentos clínicos.",
    });
  }

  // Reception listing: strictly non-psychology, releasedForReception=true, non-revoked, safe metadata only
  if (isSecretary && !isDoctor && !isPsychologist) {
    const receptionConditions: SQL[] = [
      inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]),
      ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"),
      isNull(clinicalDocuments.revokedAt),
    ];

    if (parsedFilters.patientId !== undefined) {
      receptionConditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
    }
    if (parsedFilters.encounterId !== undefined) {
      receptionConditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
    }

    const rows = await db
      .select({
        id: clinicalDocuments.id,
        encounterId: clinicalDocuments.encounterId,
        patientId: clinicalDocuments.patientId,
        documentType: clinicalDocuments.documentType,
        verificationCode: clinicalDocuments.verificationCode,
        issuedAt: clinicalDocuments.issuedAt,
        payload: clinicalDocuments.payload,
        professionalName: users.fullName,
      })
      .from(clinicalDocuments)
      .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(and(...receptionConditions))
      .orderBy(desc(clinicalDocuments.issuedAt));

    const releasedItems: ReceptionClinicalDocumentSummary[] = [];
    for (const row of rows) {
      const parsedPayload = parsePersistedPayload(row.payload);
      if (parsedPayload.releasedForReception !== true) {
        continue;
      }
      releasedItems.push({
        id: row.id,
        encounterId: row.encounterId,
        patientId: row.patientId,
        documentType: row.documentType,
        title: parsedPayload.title ?? resolveDocumentTitlePt(row.documentType, parsedPayload),
        verificationCode: row.verificationCode,
        issuedAt: row.issuedAt,
        releasedForReception: true,
        professionalName: row.professionalName,
      });
    }

    await recordAuditEvent(db, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_LISTED",
      resourceType: "clinical_documents",
      resourceId: null,
      patientId: parsedFilters.patientId ?? null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId: parsedFilters.encounterId ?? null,
        receptionReleasedOnly: true,
        resultCount: releasedItems.length,
      },
    });

    return releasedItems;
  }

  const conditions: SQL[] = [];

  if (parsedFilters.patientId !== undefined) {
    conditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
  }
  if (parsedFilters.encounterId !== undefined) {
    conditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
  }

  if (isPsychologist && !isDoctor) {
    // Strict CFP/CRP isolation: psychologist sees ONLY their own psychology declarations
    if (actor.professionalId === null) {
      throw new AuthorizationError({
        actorId: actor.userId,
        resource: "psychology_documents",
        action: "read",
        userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
      });
    }
    conditions.push(eq(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
    conditions.push(eq(clinicalDocuments.professionalId, actor.professionalId));
  } else {
    // Physicians never see psychology declarations (CFP/CRP isolation)
    conditions.push(inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]));
    conditions.push(ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
  }

  const rows = await db
    .select()
    .from(clinicalDocuments)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(clinicalDocuments.issuedAt));

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "DOCUMENT_LISTED",
    resourceType: "clinical_documents",
    resourceId: null,
    patientId: parsedFilters.patientId ?? null,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      encounterId: parsedFilters.encounterId ?? null,
      resultCount: rows.length,
    },
  });

  return rows.map((row) => {
    const parsedPayload = parsePersistedPayload(row.payload);
    return {
      id: row.id,
      encounterId: row.encounterId,
      patientId: row.patientId,
      professionalId: row.professionalId,
      documentType: row.documentType,
      verificationCode: row.verificationCode,
      releasedForReception: parsedPayload.releasedForReception,
      pdfSha256: row.pdfSha256,
      issuedAt: row.issuedAt,
      revokedAt: row.revokedAt,
      revocationReason: row.revocationReason,
      payload: parsedPayload,
    };
  });
}

/**
 * Creates a clinical document in `clinical_documents` with a unique verification code,
 * deterministic SHA-256 PDF hash, and fail-closed `DOCUMENT_CREATED` audit event.
 */
export async function createClinicalDocument(
  actor: AuthActor,
  input: CreateClinicalDocumentInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalDocument> {
  const parsed = createClinicalDocumentSchema.parse(input);
  const resource = resolveDocumentResource(parsed.documentType);

  try {
    assertAuthorized(actor, resource, "create", {
      recordOwnerProfessionalId: actor.professionalId,
    });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        db,
        actor,
        resource,
        null,
        parsed.patientId ?? null,
        clientMeta,
        `Denied create on ${resource}`,
      );
    }
    throw error;
  }

  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    await recordAccessDenied(
      db,
      actor,
      resource,
      null,
      parsed.patientId ?? null,
      clientMeta,
      "Missing professionalId on clinical actor",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "create",
      userMessagePtBr: "Perfil profissional ativo obrigatório para emitir documentos.",
    });
  }

  const issuingProfessionalId = actor.professionalId;

  // Psychology declarations are NEVER released to reception (CFP/CRP isolation)
  const effectiveReleasedForReception =
    parsed.documentType === "PSYCHOLOGY_DECLARATION" ? false : parsed.releasedForReception;

  // CFM Res. 2.381/2024 & CFP Res. 06/2019: strip CID-10 on prohibited types or when includeCid10 !== true
  const isCid10Prohibited =
    parsed.documentType === "PSYCHOLOGY_DECLARATION" ||
    (parsed.documentType === "MEDICAL_CERTIFICATE" && parsed.certificateKind === "COMPARECIMENTO");
  const effectiveIncludeCid10 = isCid10Prohibited ? false : parsed.includeCid10 === true;
  const effectiveCid10Code =
    !isCid10Prohibited &&
    effectiveIncludeCid10 &&
    parsed.cid10Code !== undefined &&
    parsed.cid10Code.trim().length > 0
      ? parsed.cid10Code.trim().toUpperCase()
      : undefined;

  const validatedPayload = persistedDocumentPayloadSchema.parse({
    schemaVersion: 1,
    ...(parsed.title !== undefined ? { title: parsed.title } : {}),
    body: parsed.body,
    releasedForReception: effectiveReleasedForReception,
    ...(parsed.prescriptionCategory !== undefined
      ? { prescriptionCategory: parsed.prescriptionCategory }
      : {}),
    ...(parsed.continuousUse !== undefined ? { continuousUse: parsed.continuousUse } : {}),
    ...(parsed.certificateKind !== undefined ? { certificateKind: parsed.certificateKind } : {}),
    ...(parsed.companionName !== undefined ? { companionName: parsed.companionName } : {}),
    ...(parsed.companionCpf !== undefined ? { companionCpf: parsed.companionCpf } : {}),
    ...(parsed.requesterName !== undefined ? { requesterName: parsed.requesterName } : {}),
    ...(parsed.followUpPeriod !== undefined ? { followUpPeriod: parsed.followUpPeriod } : {}),
    ...(parsed.examDate !== undefined ? { examDate: parsed.examDate } : {}),
    ...(parsed.equipment !== undefined ? { equipment: parsed.equipment } : {}),
    ...(effectiveCid10Code !== undefined ? { cid10Code: effectiveCid10Code } : {}),
    ...(!isCid10Prohibited && parsed.includeCid10 !== undefined
      ? { includeCid10: effectiveIncludeCid10 }
      : {}),
    ...(parsed.daysOff !== undefined ? { daysOff: parsed.daysOff } : {}),
    ...(parsed.startDate !== undefined ? { startDate: parsed.startDate } : {}),
    ...(parsed.purpose !== undefined ? { purpose: parsed.purpose } : {}),
    ...(parsed.targetSpecialty !== undefined ? { targetSpecialty: parsed.targetSpecialty } : {}),
    ...(parsed.destination !== undefined ? { destination: parsed.destination } : {}),
    ...(parsed.examTitle !== undefined ? { examTitle: parsed.examTitle } : {}),
    ...(parsed.clinicalIndication !== undefined
      ? { clinicalIndication: parsed.clinicalIndication }
      : {}),
    ...(parsed.requestingPhysician !== undefined
      ? { requestingPhysician: parsed.requestingPhysician }
      : {}),
    ...(parsed.technique !== undefined ? { technique: parsed.technique } : {}),
    ...(parsed.findings !== undefined ? { findings: parsed.findings } : {}),
    ...(parsed.impression !== undefined ? { impression: parsed.impression } : {}),
    ...(parsed.items !== undefined ? { items: parsed.items } : {}),
    ...(parsed.exams !== undefined ? { exams: parsed.exams } : {}),
    ...(parsed.attendanceDate !== undefined ? { attendanceDate: parsed.attendanceDate } : {}),
    ...(parsed.startTime !== undefined ? { startTime: parsed.startTime } : {}),
    ...(parsed.endTime !== undefined ? { endTime: parsed.endTime } : {}),
    ...(parsed.observations !== undefined ? { observations: parsed.observations } : {}),
  });

  return db.transaction(async (tx) => {
    const [encounterRow] = await tx
      .select({
        id: encounters.id,
        patientId: encounters.patientId,
      })
      .from(encounters)
      .where(eq(encounters.id, parsed.encounterId))
      .limit(1);

    if (encounterRow === undefined) {
      throw new DocumentEncounterNotFoundError(parsed.encounterId);
    }

    if (parsed.patientId !== undefined && parsed.patientId !== encounterRow.patientId) {
      throw new DocumentPatientMismatchError();
    }

    const [patientRow] = await tx
      .select({
        id: patients.id,
        fullName: patients.fullName,
        socialName: patients.socialName,
        cpf: patients.cpf,
        birthDate: patients.birthDate,
        biologicalSex: patients.biologicalSex,
        addressStreet: patients.addressStreet,
        addressNumber: patients.addressNumber,
        addressComplement: patients.addressComplement,
        addressNeighborhood: patients.addressNeighborhood,
        addressCity: patients.addressCity,
        addressUf: patients.addressUf,
        addressCep: patients.addressCep,
      })
      .from(patients)
      .where(eq(patients.id, encounterRow.patientId))
      .limit(1);

    if (patientRow === undefined) {
      throw new DocumentEncounterNotFoundError(parsed.encounterId);
    }

    const [professionalRow] = await tx
      .select({
        id: professionals.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        signatureTitlePt: professionals.signatureTitlePt,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(professionals.id, issuingProfessionalId))
      .limit(1);

    if (professionalRow === undefined) {
      throw new AuthorizationError({
        actorId: actor.userId,
        resource,
        action: "create",
        userMessagePtBr: "Profissional emissor não encontrado ou inativo.",
      });
    }

    const documentId = generateUuidV7();
    const verificationCode = generateVerificationCode();
    const issuedAt = new Date();
    const clinicProfile = await resolveEffectiveClinicProfile(tx);

    const pdfBytes = await renderClinicalDocumentPdfBytes({
      documentType: parsed.documentType,
      verificationCode,
      issuedAt,
      clinic: clinicProfile,
      patient: {
        fullName: patientRow.fullName,
        socialName: patientRow.socialName,
        cpf: patientRow.cpf,
        birthDate: patientRow.birthDate,
        biologicalSex: patientRow.biologicalSex,
        addressStreet: patientRow.addressStreet,
        addressNumber: patientRow.addressNumber,
        addressComplement: patientRow.addressComplement,
        addressNeighborhood: patientRow.addressNeighborhood,
        addressCity: patientRow.addressCity,
        addressUf: patientRow.addressUf,
        addressCep: patientRow.addressCep,
      },
      professional: {
        fullName: professionalRow.fullName,
        signatureTitlePt: professionalRow.signatureTitlePt,
        councilType: professionalRow.councilType,
        councilNumber: professionalRow.councilNumber,
        councilUf: professionalRow.councilUf,
        rqeNumber: professionalRow.rqeNumber,
        email: professionalRow.email,
        phone: professionalRow.phone,
      },
      payload: validatedPayload,
    });

    const pdfSha256 = sha256Hex(pdfBytes);

    const [created] = await tx
      .insert(clinicalDocuments)
      .values({
        id: documentId,
        encounterId: encounterRow.id,
        patientId: encounterRow.patientId,
        professionalId: issuingProfessionalId,
        documentType: parsed.documentType,
        payload: validatedPayload,
        verificationCode,
        pdfSha256,
        issuedAt,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Clinical document insert returned no row");
    }

    let createdExamOrdersCount = 0;
    if (
      parsed.documentType === "EXAM_REQUEST" &&
      validatedPayload.exams !== undefined &&
      validatedPayload.exams.length > 0
    ) {
      const trimmedIndication = validatedPayload.body.trim();
      const clinicalIndication = trimmedIndication.length > 0 ? trimmedIndication : null;

      await tx.insert(examOrders).values(
        validatedPayload.exams.map((examName) => ({
          id: generateUuidV7(),
          patientId: encounterRow.patientId,
          encounterId: encounterRow.id,
          sourceDocumentId: created.id,
          requestedByProfessionalId: issuingProfessionalId,
          examName: examName.trim(),
          clinicalIndication,
          status: "PENDING" as const,
        })),
      );
      createdExamOrdersCount = validatedPayload.exams.length;
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_CREATED",
      resourceType: resource,
      resourceId: created.id,
      patientId: created.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentType: created.documentType,
        encounterId: created.encounterId,
        verificationCode: created.verificationCode,
        releasedForReception: effectiveReleasedForReception,
        pdfSha256,
        ...(createdExamOrdersCount > 0 ? { createdExamOrdersCount } : {}),
      },
    });

    return created;
  });
}

/**
 * Revokes an issued clinical document, cascades revocation to all active
 * `document_share_links` for that document, and records a fail-closed
 * `DOCUMENT_REVOKED` audit event within a single DB transaction.
 *
 * RBAC:
 * - `PSYCHOLOGY_DECLARATION`: strictly owner `PSYCHOLOGIST` (active CRP) only.
 * - Medical documents: issuing professional (`DOCTOR`/`PSYCHOLOGIST` matching
 *   `professionalId`) or any `DOCTOR` with active CRM.
 * - `SECRETARY` and `ADMIN`-only actors are ALWAYS denied (403 + `ACCESS_DENIED`).
 */
export async function revokeClinicalDocument(
  actor: AuthActor,
  documentId: string,
  input: RevokeClinicalDocumentInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalDocument> {
  const validDocumentId = documentIdParamSchema.parse(documentId);
  const parsedInput = revokeClinicalDocumentSchema.parse(input);

  const [existing] = await db
    .select()
    .from(clinicalDocuments)
    .where(eq(clinicalDocuments.id, validDocumentId))
    .limit(1);

  if (existing === undefined) {
    throw new ClinicalDocumentNotFoundError(validDocumentId);
  }

  const resource = resolveDocumentResource(existing.documentType);
  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isOwner =
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0 &&
    actor.professionalId === existing.professionalId;

  const canRevoke =
    existing.documentType === "PSYCHOLOGY_DECLARATION"
      ? isPsychologist && isOwner
      : isDoctor || (isPsychologist && isOwner);

  if (!canRevoke) {
    await recordAccessDenied(
      db,
      actor,
      resource,
      existing.id,
      existing.patientId,
      clientMeta,
      `Denied revoke on ${resource}`,
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "update",
      userMessagePtBr:
        existing.documentType === "PSYCHOLOGY_DECLARATION"
          ? "Acesso negado: apenas o psicólogo emissor com registro CRP ativo pode anular esta declaração."
          : "Acesso negado: apenas o profissional emissor ou um médico habilitado pode anular este documento.",
    });
  }

  if (existing.revokedAt !== null) {
    throw new DocumentRevokedError(existing.id);
  }

  return db.transaction(async (tx) => {
    const now = new Date();

    const [revoked] = await tx
      .update(clinicalDocuments)
      .set({
        revokedAt: now,
        revocationReason: parsedInput.reason,
      })
      .where(and(eq(clinicalDocuments.id, validDocumentId), isNull(clinicalDocuments.revokedAt)))
      .returning();

    if (revoked === undefined) {
      throw new DocumentRevokedError(validDocumentId);
    }

    const revokedShareLinks = await tx
      .update(documentShareLinks)
      .set({ revokedAt: now })
      .where(
        and(
          eq(documentShareLinks.documentId, validDocumentId),
          isNull(documentShareLinks.revokedAt),
        ),
      )
      .returning({ id: documentShareLinks.id });

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_REVOKED",
      resourceType: resource,
      resourceId: revoked.id,
      patientId: revoked.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentType: revoked.documentType,
        encounterId: revoked.encounterId,
        verificationCode: revoked.verificationCode,
        revokedShareLinksCount: revokedShareLinks.length,
      },
    });

    return revoked;
  });
}

/**
 * Renders the branded Clínica Chang PDF for an existing clinical document after
 * verifying RBAC (including `releasedForReception` for `SECRETARY` and strict
 * CFP/CRP owner isolation for `PSYCHOLOGY_DECLARATION`) and recording a
 * fail-closed `DOCUMENT_EXPORTED` audit event.
 */
export async function renderClinicalDocumentPdf(
  actor: AuthActor,
  documentId: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<RenderedClinicalDocumentPdf> {
  const validDocumentId = documentIdParamSchema.parse(documentId);

  const [row] = await db
    .select({
      document: clinicalDocuments,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      patientCpf: patients.cpf,
      patientBirthDate: patients.birthDate,
      patientBiologicalSex: patients.biologicalSex,
      patientAddressStreet: patients.addressStreet,
      patientAddressNumber: patients.addressNumber,
      patientAddressComplement: patients.addressComplement,
      patientAddressNeighborhood: patients.addressNeighborhood,
      patientAddressCity: patients.addressCity,
      patientAddressUf: patients.addressUf,
      patientAddressCep: patients.addressCep,
      professionalFullName: users.fullName,
      professionalEmail: users.email,
      professionalPhone: users.phone,
      signatureTitlePt: professionals.signatureTitlePt,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      rqeNumber: professionals.rqeNumber,
    })
    .from(clinicalDocuments)
    .innerJoin(patients, eq(clinicalDocuments.patientId, patients.id))
    .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(clinicalDocuments.id, validDocumentId))
    .limit(1);

  if (row === undefined) {
    throw new ClinicalDocumentNotFoundError(validDocumentId);
  }

  const parsedPayload = parsePersistedPayload(row.document.payload);
  const resource = resolveDocumentResource(row.document.documentType);

  try {
    assertAuthorized(actor, resource, "export", {
      recordOwnerProfessionalId: row.document.professionalId,
      releasedForReception:
        row.document.documentType === "PSYCHOLOGY_DECLARATION"
          ? false
          : parsedPayload.releasedForReception,
    });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAccessDenied(
        db,
        actor,
        resource,
        row.document.id,
        row.document.patientId,
        clientMeta,
        `Denied PDF export on ${resource}`,
      );
    }
    throw error;
  }

  if (row.document.revokedAt !== null) {
    throw new DocumentRevokedError(row.document.id);
  }

  const clinicProfile = await resolveEffectiveClinicProfile(db);

  const bytes = await renderClinicalDocumentPdfBytes({
    documentType: row.document.documentType,
    verificationCode: row.document.verificationCode,
    issuedAt: row.document.issuedAt,
    clinic: clinicProfile,
    patient: {
      fullName: row.patientFullName,
      socialName: row.patientSocialName,
      cpf: row.patientCpf,
      birthDate: row.patientBirthDate,
      biologicalSex: row.patientBiologicalSex,
      addressStreet: row.patientAddressStreet,
      addressNumber: row.patientAddressNumber,
      addressComplement: row.patientAddressComplement,
      addressNeighborhood: row.patientAddressNeighborhood,
      addressCity: row.patientAddressCity,
      addressUf: row.patientAddressUf,
      addressCep: row.patientAddressCep,
    },
    professional: {
      fullName: row.professionalFullName,
      signatureTitlePt: row.signatureTitlePt,
      councilType: row.councilType,
      councilNumber: row.councilNumber,
      councilUf: row.councilUf,
      rqeNumber: row.rqeNumber,
      email: row.professionalEmail,
      phone: row.professionalPhone,
    },
    payload: parsedPayload,
  });

  const sha256 = sha256Hex(bytes);

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "DOCUMENT_EXPORTED",
    resourceType: resource,
    resourceId: row.document.id,
    patientId: row.document.patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      documentType: row.document.documentType,
      verificationCode: row.document.verificationCode,
      releasedForReception: parsedPayload.releasedForReception,
      pdfSha256: sha256,
    },
  });

  return {
    bytes,
    fileName: buildSafePdfFileName(row.document.documentType, row.document.verificationCode),
    mimeType: "application/pdf",
    verificationCode: row.document.verificationCode,
    sha256,
  };
}
