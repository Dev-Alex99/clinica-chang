import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  clinicalDocuments,
  documentShareLinks,
  patients,
  professionals,
  users,
} from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicProfile } from "@/lib/env";
import {
  ClinicalDocumentNotFoundError,
  documentIdParamSchema,
  persistedDocumentPayloadSchema,
  resolveDocumentResource,
} from "./document-service";
import { DOCUMENT_TITLE_PT, renderClinicalDocumentPdfBytes } from "./pdf-renderer";

export const DEFAULT_SHARE_EXPIRES_IN_HOURS = 72;
export const MAX_SHARE_FAILED_ATTEMPTS = 5;
const SHARE_TOKEN_BYTES = 32;

export const createDocumentShareLinkOptionsSchema = z.object({
  expiresInHours: z
    .number()
    .int("O prazo de expiração deve ser um número inteiro de horas.")
    .min(1, "O prazo mínimo de expiração é de 1 hora.")
    .max(24 * 30, "O prazo máximo de expiração é de 30 dias.")
    .optional()
    .default(DEFAULT_SHARE_EXPIRES_IN_HOURS),
});

export type CreateDocumentShareLinkOptions = z.input<
  typeof createDocumentShareLinkOptionsSchema
>;

export const cpfLast4Schema = z
  .string()
  .trim()
  .regex(/^\d{4}$/, "Informe os 4 últimos dígitos do CPF.");

export const downloadSharedDocumentBodySchema = z.object({
  cpfLast4: cpfLast4Schema,
});

export class DocumentRevokedError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code = "CLINICAL_DOCUMENT_REVOKED" as const;
  public readonly documentId: string;
  public readonly userMessagePtBr =
    "Este documento foi revogado e não pode ser compartilhado.";

  constructor(documentId: string) {
    super(`Clinical document ${documentId} has been revoked`);
    this.name = "DocumentRevokedError";
    this.documentId = documentId;
  }
}

export class DocumentShareMissingCpfError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "PATIENT_CPF_REQUIRED" as const;
  public readonly userMessagePtBr =
    "Paciente não possui CPF cadastrado para proteção do link.";

  constructor() {
    super("Patient does not have a registered CPF for share link protection");
    this.name = "DocumentShareMissingCpfError";
  }
}

export class DocumentShareGoneError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code = "DOCUMENT_SHARE_UNAVAILABLE" as const;
  public readonly userMessagePtBr =
    "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.";

  constructor(reason = "Document share link is unavailable") {
    super(reason);
    this.name = "DocumentShareGoneError";
  }
}

export class DocumentSharePinMismatchError extends Error {
  public readonly statusCode = 403 as const;
  public readonly code = "INVALID_CPF_PIN" as const;
  public readonly userMessagePtBr = "Dígitos do CPF incorretos.";

  constructor() {
    super("Provided CPF last 4 digits do not match patient record");
    this.name = "DocumentSharePinMismatchError";
  }
}

export interface CreatedDocumentShareLink {
  readonly id: string;
  readonly token: string;
  readonly path: string;
  readonly expiresAt: Date;
}

export interface PublicDocumentShareMeta {
  readonly valid: true;
  readonly clinicName: string;
  readonly documentType: ClinicalDocumentType;
  readonly title: string;
  readonly patientInitials: string;
  readonly expiresAt: Date;
}

export interface DownloadedSharedDocumentPdf {
  readonly pdfBytes: Uint8Array;
  readonly filename: string;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function hashShareToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function generateShareToken(): string {
  return randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
}

function extractCpfDigits(cpf: string | null): string {
  if (cpf === null) {
    return "";
  }
  return cpf.replace(/\D/g, "");
}

function extractInitials(fullName: string, socialName: string | null): string {
  const source =
    socialName !== null && socialName.trim().length > 0 ? socialName.trim() : fullName.trim();
  const parts = source.split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) {
    return "";
  }
  return parts.map((part) => `${part.charAt(0).toUpperCase()}.`).join(" ");
}

function buildSafePdfFilename(
  documentType: ClinicalDocumentType,
  verificationCode: string,
): string {
  const slug = documentType.toLowerCase().replace(/[^a-z0-9_]/g, "");
  const code = verificationCode.replace(/[^A-Z0-9-]/g, "");
  return `clinica-chang-${slug}-${code}.pdf`;
}

function normalizeRawToken(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (trimmed.length < 16 || trimmed.length > 256) {
    return null;
  }
  return trimmed;
}

function isLinkUnavailable(link: {
  readonly revokedAt: Date | null;
  readonly expiresAt: Date;
  readonly failedAttempts: number;
}): boolean {
  return (
    link.revokedAt !== null ||
    link.expiresAt.getTime() <= Date.now() ||
    link.failedAttempts >= MAX_SHARE_FAILED_ATTEMPTS
  );
}

/**
 * Creates a CPF-protected temporary share link for a clinical document.
 *
 * Security invariants:
 * - Rejects revoked documents (`revokedAt IS NOT NULL`).
 * - NEVER allows sharing `PSYCHOLOGY_DECLARATION` unless created by the owning CRP `PSYCHOLOGIST`.
 * - `SECRETARY` can ONLY share non-psychology documents where `releasedForReception === true`.
 * - Requires the patient to have a registered CPF (at least 4 digits) for PIN verification.
 * - Stores ONLY `sha256(token)` in `document_share_links.token_hash`.
 * - Records a fail-closed `DOCUMENT_SHARE_CREATED` audit event.
 */
export async function createDocumentShareLink(
  actor: AuthActor,
  documentId: string,
  options: CreateDocumentShareLinkOptions = {},
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<CreatedDocumentShareLink> {
  const validDocumentId = documentIdParamSchema.parse(documentId);
  const parsedOptions = createDocumentShareLinkOptionsSchema.parse(options);

  const [row] = await db
    .select({
      document: clinicalDocuments,
      patientCpf: patients.cpf,
    })
    .from(clinicalDocuments)
    .innerJoin(patients, eq(clinicalDocuments.patientId, patients.id))
    .where(eq(clinicalDocuments.id, validDocumentId))
    .limit(1);

  if (row === undefined) {
    throw new ClinicalDocumentNotFoundError(validDocumentId);
  }

  if (row.document.revokedAt !== null) {
    throw new DocumentRevokedError(validDocumentId);
  }

  const parsedPayload = persistedDocumentPayloadSchema.parse(row.document.payload);
  const resource = resolveDocumentResource(row.document.documentType);

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isSecretary = hasRole(actor, "SECRETARY");

  let authorized = false;
  let denialReason = "Actor not authorized to share document";
  let denialMessage = "Acesso negado para compartilhar este documento.";

  if (row.document.documentType === "PSYCHOLOGY_DECLARATION") {
    authorized =
      isPsychologist &&
      actor.professionalId !== null &&
      actor.professionalId === row.document.professionalId;
    denialReason = "Only owning CRP psychologist may share PSYCHOLOGY_DECLARATION";
    denialMessage = "Acesso restrito ao psicólogo responsável com registro CRP ativo.";
  } else {
    authorized = isDoctor || (isSecretary && parsedPayload.releasedForReception === true);
    denialReason = isSecretary
      ? "Secretary cannot share document not released for reception"
      : "Only authorized physician or reception staff may share medical document";
  }

  if (!authorized) {
    await recordAuditEvent(db, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: resource,
      resourceId: row.document.id,
      patientId: row.document.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reason: denialReason },
    });

    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action: "export",
      userMessagePtBr: denialMessage,
    });
  }

  const cpfDigits = extractCpfDigits(row.patientCpf);
  if (cpfDigits.length < 4) {
    throw new DocumentShareMissingCpfError();
  }

  const token = generateShareToken();
  const tokenHash = hashShareToken(token);
  const expiresAt = new Date(Date.now() + parsedOptions.expiresInHours * 60 * 60 * 1000);

  return db.transaction(async (tx) => {
    const id = generateUuidV7();
    const [created] = await tx
      .insert(documentShareLinks)
      .values({
        id,
        documentId: row.document.id,
        tokenHash,
        createdByUserId: actor.userId,
        expiresAt,
      })
      .returning({
        id: documentShareLinks.id,
        expiresAt: documentShareLinks.expiresAt,
      });

    if (created === undefined) {
      throw new Error("Document share link insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_SHARE_CREATED",
      resourceType: "document_share_links",
      resourceId: created.id,
      patientId: row.document.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentId: row.document.id,
        documentType: row.document.documentType,
        expiresAt: created.expiresAt.toISOString(),
      },
    });

    return {
      id: created.id,
      token,
      path: `/documento/${token}`,
      expiresAt: created.expiresAt,
    };
  });
}

/**
 * Public (unauthenticated) metadata lookup for a document share link.
 * Exposes ONLY non-sensitive metadata (clinic name, document type/title, patient initials,
 * and expiration timestamp). Never exposes full name, CPF, or clinical content.
 * Rejects expired, revoked, or locked (`failedAttempts >= 5`) links with HTTP 410.
 */
export async function getPublicDocumentShareMeta(
  rawToken: string,
  db: AppDatabase = getDb(),
): Promise<PublicDocumentShareMeta> {
  const normalizedToken = normalizeRawToken(rawToken);
  if (normalizedToken === null) {
    throw new DocumentShareGoneError("Invalid share token format");
  }

  const tokenHash = hashShareToken(normalizedToken);

  const [row] = await db
    .select({
      link: {
        id: documentShareLinks.id,
        expiresAt: documentShareLinks.expiresAt,
        failedAttempts: documentShareLinks.failedAttempts,
        revokedAt: documentShareLinks.revokedAt,
      },
      document: {
        documentType: clinicalDocuments.documentType,
        payload: clinicalDocuments.payload,
        revokedAt: clinicalDocuments.revokedAt,
      },
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
    })
    .from(documentShareLinks)
    .innerJoin(clinicalDocuments, eq(documentShareLinks.documentId, clinicalDocuments.id))
    .innerJoin(patients, eq(clinicalDocuments.patientId, patients.id))
    .where(eq(documentShareLinks.tokenHash, tokenHash))
    .limit(1);

  if (row === undefined || row.document.revokedAt !== null || isLinkUnavailable(row.link)) {
    throw new DocumentShareGoneError();
  }

  const parsedPayload = persistedDocumentPayloadSchema.parse(row.document.payload);
  const clinic = getClinicProfile();

  return {
    valid: true as const,
    clinicName: clinic.name,
    documentType: row.document.documentType,
    title: parsedPayload.title ?? DOCUMENT_TITLE_PT[row.document.documentType],
    patientInitials: extractInitials(row.patientFullName, row.patientSocialName),
    expiresAt: row.link.expiresAt,
  };
}

/**
 * Public (unauthenticated) PDF download protected by the last 4 digits of the patient's CPF.
 *
 * Uses `SELECT ... FOR UPDATE` on `document_share_links` to prevent concurrent brute-force races.
 * Commits `failedAttempts` increments + `DOCUMENT_SHARE_FAILED` audit event on PIN mismatch,
 * and locks out the link permanently once `failedAttempts >= 5` (HTTP 410).
 */
export async function downloadSharedDocumentPdf(
  rawToken: string,
  cpfLast4: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<DownloadedSharedDocumentPdf> {
  const validCpfLast4 = cpfLast4Schema.parse(cpfLast4);
  const normalizedToken = normalizeRawToken(rawToken);
  if (normalizedToken === null) {
    throw new DocumentShareGoneError("Invalid share token format");
  }

  const tokenHash = hashShareToken(normalizedToken);

  type TxOutcome =
    | { readonly matched: false }
    | { readonly matched: true; readonly pdfBytes: Uint8Array; readonly filename: string };

  const outcome = await db.transaction<TxOutcome>(async (tx) => {
    const [linkRow] = await tx
      .select()
      .from(documentShareLinks)
      .where(eq(documentShareLinks.tokenHash, tokenHash))
      .for("update")
      .limit(1);

    if (linkRow === undefined || isLinkUnavailable(linkRow)) {
      throw new DocumentShareGoneError();
    }

    const [docRow] = await tx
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
      .where(eq(clinicalDocuments.id, linkRow.documentId))
      .limit(1);

    if (docRow === undefined || docRow.document.revokedAt !== null) {
      throw new DocumentShareGoneError();
    }

    const patientCpfDigits = extractCpfDigits(docRow.patientCpf);
    if (patientCpfDigits.length < 4) {
      throw new DocumentShareGoneError("Patient CPF unavailable");
    }

    const expectedLast4 = patientCpfDigits.slice(-4);
    const providedBuf = Buffer.from(validCpfLast4, "utf8");
    const expectedBuf = Buffer.from(expectedLast4, "utf8");
    const isMatch =
      providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf);

    if (!isMatch) {
      const nextFailedAttempts = linkRow.failedAttempts + 1;
      await tx
        .update(documentShareLinks)
        .set({ failedAttempts: nextFailedAttempts })
        .where(eq(documentShareLinks.id, linkRow.id));

      await recordAuditEvent(tx, {
        actorId: null,
        actorRole: "PUBLIC_PATIENT",
        action: "DOCUMENT_SHARE_FAILED",
        resourceType: "document_share_links",
        resourceId: linkRow.id,
        patientId: docRow.document.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          documentId: docRow.document.id,
          failedAttempts: nextFailedAttempts,
          locked: nextFailedAttempts >= MAX_SHARE_FAILED_ATTEMPTS,
        },
      });

      // Return normally so the transaction COMMITS the failedAttempts increment and audit log.
      return { matched: false as const };
    }

    const nextAccessCount = linkRow.accessCount + 1;
    await tx
      .update(documentShareLinks)
      .set({ accessCount: nextAccessCount })
      .where(eq(documentShareLinks.id, linkRow.id));

    const parsedPayload = persistedDocumentPayloadSchema.parse(docRow.document.payload);
    const pdfBytes = await renderClinicalDocumentPdfBytes({
      documentType: docRow.document.documentType,
      verificationCode: docRow.document.verificationCode,
      issuedAt: docRow.document.issuedAt,
      patient: {
        fullName: docRow.patientFullName,
        socialName: docRow.patientSocialName,
        cpf: docRow.patientCpf,
        birthDate: docRow.patientBirthDate,
      },
      professional: {
        fullName: docRow.professionalFullName,
        signatureTitlePt: docRow.signatureTitlePt,
        councilType: docRow.councilType,
        councilNumber: docRow.councilNumber,
        councilUf: docRow.councilUf,
        rqeNumber: docRow.rqeNumber,
      },
      payload: parsedPayload,
    });

    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "PUBLIC_PATIENT",
      action: "DOCUMENT_SHARE_DOWNLOADED",
      resourceType: "document_share_links",
      resourceId: linkRow.id,
      patientId: docRow.document.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        documentId: docRow.document.id,
        documentType: docRow.document.documentType,
        accessCount: nextAccessCount,
      },
    });

    return {
      matched: true as const,
      pdfBytes,
      filename: buildSafePdfFilename(
        docRow.document.documentType,
        docRow.document.verificationCode,
      ),
    };
  });

  if (!outcome.matched) {
    throw new DocumentSharePinMismatchError();
  }

  return {
    pdfBytes: outcome.pdfBytes,
    filename: outcome.filename,
  };
}
