import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { clinicalDocuments, documentShareLinks, patients } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { TenantScope } from "@/db/tenant-scope";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import {
  ClinicalDocumentNotFoundError,
  documentIdParamSchema,
  persistedDocumentPayloadSchema,
  resolveDocumentResource,
} from "./document-service";
import { DocumentPdfIntegrityError, getIssuedDocumentPdf } from "./issued-document-pdf";
import { openDocumentChart } from "./document-listing";
import { DOCUMENT_TITLE_PT } from "./pdf-renderer";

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
  return `${slug}-${code}.pdf`;
}

function normalizeRawToken(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (trimmed.length < 16 || trimmed.length > 256) {
    return null;
  }
  return trimmed;
}

/**
 * The clinic that issued a shared link, found by its token hash (spec 02, D10). A malformed or
 * unknown token, or one of a suspended clinic, is the same 410 as an expired link.
 */
async function locateShareLink(
  rawToken: string,
  database: AppDatabase | undefined,
): Promise<{ readonly scope: TenantScope; readonly tokenHash: string }> {
  const normalizedToken = normalizeRawToken(rawToken);
  if (normalizedToken === null) {
    throw new DocumentShareGoneError("Invalid share token format");
  }
  const tokenHash = hashShareToken(normalizedToken);
  const scope = await locateTenantScope("shareToken", tokenHash, database);
  if (scope === null) {
    throw new DocumentShareGoneError();
  }
  return { scope, tokenHash };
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
  scope: TenantScope,
  actor: AuthActor,
  documentId: string,
  options: CreateDocumentShareLinkOptions = {},
  clientMeta: RequestClientMetadata,
): Promise<CreatedDocumentShareLink> {
  const validDocumentId = documentIdParamSchema.parse(documentId);
  const parsedOptions = createDocumentShareLinkOptionsSchema.parse(options);

  const [row] = await scope.run(async (tx) => {
    const rows = await tx
      .select({
        document: clinicalDocuments,
        patientCpf: patients.cpf,
      })
      .from(clinicalDocuments)
      .innerJoin(patients, eq(clinicalDocuments.patientId, patients.id))
      .where(eq(clinicalDocuments.id, validDocumentId))
      .limit(1);
    if (rows[0] !== undefined) {
      await openDocumentChart(tx, actor, rows[0].document);
    }
    return rows;
  });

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
    // Own transaction: the denial stays audited although the request fails.
    await scope.run((tx) =>
      recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: resource,
        resourceId: row.document.id,
        patientId: row.document.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: denialReason },
      }),
    );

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

  return scope.run(async (tx) => {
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
 * Exposes ONLY non-sensitive metadata (clinic name from `clinic_settings`, document type/title, patient initials,
 * and expiration timestamp). Never exposes full name, CPF, or clinical content.
 * Rejects expired, revoked, or locked (`failedAttempts >= 5`) links with HTTP 410.
 */
export async function getPublicDocumentShareMeta(
  rawToken: string,
  database?: AppDatabase,
): Promise<PublicDocumentShareMeta> {
  const { scope, tokenHash } = await locateShareLink(rawToken, database);

  return scope.run(async (tx) => {
    const [row] = await tx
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
    const clinic = await getClinicBranding(tx);

    return {
      valid: true as const,
      clinicName: clinic.name,
      documentType: row.document.documentType,
      title: parsedPayload.title ?? DOCUMENT_TITLE_PT[row.document.documentType],
      patientInitials: extractInitials(row.patientFullName, row.patientSocialName),
      expiresAt: row.link.expiresAt,
    };
  });
}

/**
 * Name of the clinic that issued a shared link, for the public page's title; `null` when the
 * token is malformed, unknown or belongs to a suspended clinic. Says nothing about the document.
 */
export async function findSharedDocumentClinicName(
  rawToken: string,
  database?: AppDatabase,
): Promise<string | null> {
  const normalizedToken = normalizeRawToken(rawToken);
  if (normalizedToken === null) {
    return null;
  }
  const scope = await locateTenantScope("shareToken", hashShareToken(normalizedToken), database);
  if (scope === null) {
    return null;
  }
  return scope.run(async (tx) => (await getClinicBranding(tx)).name);
}

/**
 * Public (unauthenticated) PDF download protected by the last 4 digits of the patient's CPF.
 *
 * Uses `SELECT ... FOR UPDATE` on `document_share_links` to prevent concurrent brute-force races.
 * Commits `failedAttempts` increments + `DOCUMENT_SHARE_FAILED` audit event on PIN mismatch,
 * and locks out the link permanently once `failedAttempts >= 5` (HTTP 410).
 * Serves the stored issued bytes through `getIssuedDocumentPdf`, the same path as
 * the authenticated download; an integrity failure commits its audit, then throws.
 */
export async function downloadSharedDocumentPdf(
  rawToken: string,
  cpfLast4: string,
  clientMeta: RequestClientMetadata,
  documentStore: ImmutableObjectStore,
  database?: AppDatabase,
): Promise<DownloadedSharedDocumentPdf> {
  const validCpfLast4 = cpfLast4Schema.parse(cpfLast4);
  const { scope, tokenHash } = await locateShareLink(rawToken, database);
  const clinicStore = scopeObjectStore(documentStore, scope.clinicId);

  type TxOutcome =
    | { readonly matched: false }
    | { readonly matched: true; readonly integrityError: DocumentPdfIntegrityError }
    | { readonly matched: true; readonly pdfBytes: Uint8Array; readonly filename: string };

  const outcome = await scope.run<TxOutcome>(async (tx) => {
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
      .select({ document: clinicalDocuments, patientCpf: patients.cpf })
      .from(clinicalDocuments)
      .innerJoin(patients, eq(clinicalDocuments.patientId, patients.id))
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

    let pdfBytes: Uint8Array;
    try {
      const pdf = await getIssuedDocumentPdf(tx, clinicStore, docRow.document, {
        actorId: null,
        actorRole: "PUBLIC_PATIENT",
        resourceType: resolveDocumentResource(docRow.document.documentType),
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
      });
      pdfBytes = pdf.bytes;
    } catch (error: unknown) {
      if (error instanceof DocumentPdfIntegrityError) {
        // Return normally so the transaction COMMITS the integrity audit event.
        return { matched: true as const, integrityError: error };
      }
      throw error;
    }

    const nextAccessCount = linkRow.accessCount + 1;
    await tx
      .update(documentShareLinks)
      .set({ accessCount: nextAccessCount })
      .where(eq(documentShareLinks.id, linkRow.id));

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

  if ("integrityError" in outcome) {
    throw outcome.integrityError;
  }

  return {
    pdfBytes: outcome.pdfBytes,
    filename: outcome.filename,
  };
}
