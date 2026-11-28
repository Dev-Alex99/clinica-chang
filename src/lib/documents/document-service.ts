import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { clinicalDocuments, encounters, patients, professionals, users } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import { CLINICAL_DOCUMENT_TYPES } from "@/db/schema/enums";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { Resource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { renderClinicalDocumentPdfBytes } from "./pdf-renderer";

const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

const prescriptionItemSchema = z.object({
  medication: z.string().trim().min(1).max(200),
  dosage: z.string().trim().max(120).optional(),
  frequency: z.string().trim().max(120).optional(),
  duration: z.string().trim().max(120).optional(),
  instructions: z.string().trim().max(500).optional(),
});

export const persistedDocumentPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().trim().min(1).max(160).optional(),
  body: z.string().trim().min(1).max(20_000),
  releasedForReception: z.boolean().default(false),
  cid10Code: z.string().trim().min(1).max(10).optional(),
  includeCid10: z.boolean().optional(),
  daysOff: z.number().int().min(1).max(365).optional(),
  targetSpecialty: z.string().trim().min(1).max(160).optional(),
  destination: z.string().trim().min(1).max(200).optional(),
  examTitle: z.string().trim().min(1).max(200).optional(),
  technique: z.string().trim().min(1).max(2000).optional(),
  findings: z.string().trim().min(1).max(10_000).optional(),
  impression: z.string().trim().min(1).max(5000).optional(),
  items: z.array(prescriptionItemSchema).max(50).optional(),
  exams: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  observations: z.string().trim().max(4000).optional(),
});

export type PersistedDocumentPayload = z.infer<typeof persistedDocumentPayloadSchema>;

export const createClinicalDocumentSchema = z.object({
  encounterId: z.string().uuid("ID de atendimento inválido."),
  patientId: z.string().uuid("ID de paciente inválido.").optional(),
  documentType: z.enum(CLINICAL_DOCUMENT_TYPES),
  title: z.string().trim().min(1).max(160).optional(),
  body: z.string().trim().min(1, "O conteúdo do documento é obrigatório.").max(20_000),
  releasedForReception: z.boolean().optional().default(false),
  cid10Code: z.string().trim().min(1).max(10).optional(),
  includeCid10: z.boolean().optional(),
  daysOff: z.number().int().min(1).max(365).optional(),
  targetSpecialty: z.string().trim().min(1).max(160).optional(),
  destination: z.string().trim().min(1).max(200).optional(),
  examTitle: z.string().trim().min(1).max(200).optional(),
  technique: z.string().trim().min(1).max(2000).optional(),
  findings: z.string().trim().min(1).max(10_000).optional(),
  impression: z.string().trim().min(1).max(5000).optional(),
  items: z.array(prescriptionItemSchema).max(50).optional(),
  exams: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  observations: z.string().trim().max(4000).optional(),
});

export type CreateClinicalDocumentInput = z.input<typeof createClinicalDocumentSchema>;

export const listClinicalDocumentsFilterSchema = z.object({
  patientId: z.string().uuid("ID de paciente inválido.").optional(),
  encounterId: z.string().uuid("ID de atendimento inválido.").optional(),
});

export type ListClinicalDocumentsFilter = z.input<typeof listClinicalDocumentsFilterSchema>;

export const documentIdParamSchema = z.string().uuid("ID de documento inválido.");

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
  readonly payload: PersistedDocumentPayload;
}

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

/**
 * Maps a `clinical_documents.document_type` to its corresponding RBAC resource
 * defined in `src/lib/auth/rbac.ts`.
 */
export function resolveDocumentResource(documentType: ClinicalDocumentType): Resource {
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
  resourceType: string,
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
 * Lists clinical documents filtered by optional `patientId` and/or `encounterId`.
 *
 * RBAC:
 * - `DOCTOR` (active CRM): reads medical documents only (never `PSYCHOLOGY_DECLARATION`).
 * - `PSYCHOLOGIST` (active CRP): reads own `PSYCHOLOGY_DECLARATION` documents only.
 * - `SECRETARY` and `ADMIN`: denied (403 + `ACCESS_DENIED` audit log).
 */
export async function listClinicalDocuments(
  actor: AuthActor,
  filters: ListClinicalDocumentsFilter,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly ClinicalDocumentSummary[]> {
  const parsedFilters = listClinicalDocumentsFilterSchema.parse(filters);

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");

  if (!isDoctor && !isPsychologist) {
    await recordAccessDenied(
      db,
      actor,
      "clinical_documents",
      null,
      parsedFilters.patientId ?? null,
      clientMeta,
      "Only clinical professionals with active council registration may list clinical documents",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "read",
      userMessagePtBr:
        "Acesso negado: apenas profissionais de saúde autorizados podem listar documentos clínicos.",
    });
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

  const validatedPayload = persistedDocumentPayloadSchema.parse({
    schemaVersion: 1,
    ...(parsed.title !== undefined ? { title: parsed.title } : {}),
    body: parsed.body,
    releasedForReception: effectiveReleasedForReception,
    ...(parsed.cid10Code !== undefined ? { cid10Code: parsed.cid10Code } : {}),
    ...(parsed.includeCid10 !== undefined ? { includeCid10: parsed.includeCid10 } : {}),
    ...(parsed.daysOff !== undefined ? { daysOff: parsed.daysOff } : {}),
    ...(parsed.targetSpecialty !== undefined ? { targetSpecialty: parsed.targetSpecialty } : {}),
    ...(parsed.destination !== undefined ? { destination: parsed.destination } : {}),
    ...(parsed.examTitle !== undefined ? { examTitle: parsed.examTitle } : {}),
    ...(parsed.technique !== undefined ? { technique: parsed.technique } : {}),
    ...(parsed.findings !== undefined ? { findings: parsed.findings } : {}),
    ...(parsed.impression !== undefined ? { impression: parsed.impression } : {}),
    ...(parsed.items !== undefined ? { items: parsed.items } : {}),
    ...(parsed.exams !== undefined ? { exams: parsed.exams } : {}),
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

    const pdfBytes = await renderClinicalDocumentPdfBytes({
      documentType: parsed.documentType,
      verificationCode,
      issuedAt,
      patient: {
        fullName: patientRow.fullName,
        socialName: patientRow.socialName,
        cpf: patientRow.cpf,
        birthDate: patientRow.birthDate,
      },
      professional: {
        fullName: professionalRow.fullName,
        signatureTitlePt: professionalRow.signatureTitlePt,
        councilType: professionalRow.councilType,
        councilNumber: professionalRow.councilNumber,
        councilUf: professionalRow.councilUf,
        rqeNumber: professionalRow.rqeNumber,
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
      },
    });

    return created;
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
      professionalFullName: users.fullName,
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

  const bytes = await renderClinicalDocumentPdfBytes({
    documentType: row.document.documentType,
    verificationCode: row.document.verificationCode,
    issuedAt: row.document.issuedAt,
    patient: {
      fullName: row.patientFullName,
      socialName: row.patientSocialName,
      cpf: row.patientCpf,
      birthDate: row.patientBirthDate,
    },
    professional: {
      fullName: row.professionalFullName,
      signatureTitlePt: row.signatureTitlePt,
      councilType: row.councilType,
      councilNumber: row.councilNumber,
      councilUf: row.councilUf,
      rqeNumber: row.rqeNumber,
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
