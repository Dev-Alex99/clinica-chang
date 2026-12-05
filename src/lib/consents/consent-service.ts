import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, ne, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  clinicSettings,
  consentTerms,
  encounters,
  patients,
  professionals,
  users,
} from "@/db/schema";
import type { ConsentTermStatus } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { CLINIC_SETTINGS_DEFAULT_ID } from "@/lib/admin/clinic-settings-service";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError, canAccessPsychologyRecord } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicProfile } from "@/lib/env";
import { formatCpf, isValidCpf, stripNonDigits } from "@/lib/validators/br";
import {
  formatCouncilRegistration,
  renderConsentTermPdfBytes,
  type ConsentClinicProfile,
} from "./consent-pdf";
import {
  isPsychologyConsentTemplateKey,
  PSYCHOLOGY_CONSENT_TEMPLATE_KEY,
} from "./tcle-templates";

const CONSENT_TOKEN_BYTES = 32;
const CONSENT_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_SIGNATURE_PNG_BYTES = 300 * 1024; // 300 KB
const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

export class ConsentTermNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CONSENT_TERM_NOT_FOUND" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr = "Termo de consentimento não encontrado.") {
    super("Consent term not found");
    this.name = "ConsentTermNotFoundError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export type ConsentTermGoneReason = "SIGNED" | "EXPIRED";

export class ConsentTermGoneError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code: "CONSENT_TERM_ALREADY_SIGNED" | "CONSENT_TERM_EXPIRED";
  public readonly reason: ConsentTermGoneReason;
  public readonly userMessagePtBr: string;

  constructor(reason: ConsentTermGoneReason) {
    const code =
      reason === "SIGNED" ? "CONSENT_TERM_ALREADY_SIGNED" : "CONSENT_TERM_EXPIRED";
    const userMessagePtBr =
      reason === "SIGNED"
        ? "Este termo de consentimento já foi assinado."
        : "Este link de assinatura do termo de consentimento expirou.";
    super(`Consent term is no longer available (${reason})`);
    this.name = "ConsentTermGoneError";
    this.code = code;
    this.reason = reason;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class ConsentTermConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: "CONSENT_TERM_NOT_SIGNED" | "CONSENT_ENCOUNTER_MISMATCH";
  public readonly userMessagePtBr: string;

  constructor(
    code: "CONSENT_TERM_NOT_SIGNED" | "CONSENT_ENCOUNTER_MISMATCH",
    userMessagePtBr: string,
  ) {
    super(`Consent term conflict (${code})`);
    this.name = "ConsentTermConflictError";
    this.code = code;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class ConsentSignatureInvalidError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "INVALID_SIGNATURE_IMAGE" as const;
  public readonly userMessagePtBr: string;

  constructor(
    userMessagePtBr = "A assinatura enviada é inválida. Assine novamente na área indicada.",
  ) {
    super("Invalid PNG signature data URL");
    this.name = "ConsentSignatureInvalidError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export const consentIdParamSchema = z
  .string()
  .uuid("Identificador do termo de consentimento inválido.");

export const listPatientConsentsFilterSchema = z.object({
  patientId: z.string().uuid("Identificador do paciente inválido."),
  encounterId: z.string().uuid("Identificador do atendimento inválido.").optional(),
});

export type ListPatientConsentsFilter = z.input<typeof listPatientConsentsFilterSchema>;

export const createConsentTermSchema = z.object({
  patientId: z.string().uuid("Identificador do paciente inválido."),
  encounterId: z.string().uuid("Identificador do atendimento inválido.").nullable().optional(),
  templateKey: z
    .string()
    .trim()
    .min(2, "Informe o modelo do termo de consentimento.")
    .max(80, "Identificador do modelo muito longo."),
  title: z
    .string()
    .trim()
    .min(3, "Informe o título do termo de consentimento.")
    .max(200, "Título do termo muito longo."),
  bodyText: z
    .string()
    .trim()
    .min(10, "O texto do termo de consentimento é muito curto.")
    .max(50_000, "O texto do termo de consentimento excede o limite permitido."),
});

export type CreateConsentTermInput = z.input<typeof createConsentTermSchema>;

const optionalSignerCpfSchema = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : value))
  .refine((value) => value === null || isValidCpf(value), {
    message: "CPF inválido. Verifique os dígitos informados.",
  })
  .transform((value) => (value === null ? null : formatCpf(stripNonDigits(value))))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const signPublicConsentSchema = z.object({
  signerName: z
    .string()
    .trim()
    .min(2, "Informe o nome completo de quem está assinando.")
    .max(160, "Nome do assinante muito longo."),
  signerCpf: optionalSignerCpfSchema,
  signatureDataUrl: z
    .string()
    .trim()
    .min(PNG_DATA_URL_PREFIX.length + 1, "Desenhe sua assinatura antes de confirmar.")
    .max(400_000, "Assinatura muito grande. Limpe o quadro e assine novamente."),
  accepted: z.literal(true, {
    errorMap: () => ({
      message: "É obrigatório confirmar a leitura e o aceite do termo para assinar.",
    }),
  }),
});

export type SignPublicConsentInput = z.input<typeof signPublicConsentSchema>;

export interface ConsentTermSummary {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly councilLabel: string;
  readonly templateKey: string;
  readonly title: string;
  readonly status: ConsentTermStatus;
  readonly signerName: string | null;
  readonly signerCpf: string | null;
  readonly contentHash: string | null;
  readonly expiresAt: Date;
  readonly signedAt: Date | null;
  readonly createdAt: Date;
}

export interface CreatedConsentTermResult {
  readonly consent: ConsentTermSummary;
  readonly token: string;
  readonly path: string;
}

export interface PublicConsentMetadata {
  readonly id: string;
  readonly clinicName: string;
  readonly title: string;
  readonly bodyText: string;
  readonly patientDisplayName: string;
  readonly professionalName: string;
  readonly councilLabel: string;
  readonly expiresAt: Date;
}

export interface SignedConsentResult {
  readonly id: string;
  readonly status: "SIGNED";
  readonly signedAt: Date;
  readonly contentHash: string;
}

export interface RenderedConsentPdf {
  readonly bytes: Uint8Array;
  readonly mimeType: "application/pdf";
  readonly fileName: string;
}

export function hashConsentToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateRawConsentToken(): string {
  return randomBytes(CONSENT_TOKEN_BYTES).toString("base64url");
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function isDoctorWithCrm(actor: AuthActor): boolean {
  return (
    actor.isActive !== false &&
    hasRole(actor, "DOCTOR") &&
    hasActiveCouncil(actor, "CRM") &&
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0
  );
}

function isPsychologistWithCrp(actor: AuthActor): boolean {
  return (
    actor.isActive !== false &&
    hasRole(actor, "PSYCHOLOGIST") &&
    hasActiveCouncil(actor, "CRP") &&
    actor.professionalId !== null &&
    actor.professionalId.trim().length > 0
  );
}

function computeEffectiveStatus(
  status: ConsentTermStatus,
  expiresAt: Date,
  now: Date,
): ConsentTermStatus {
  if (status === "PENDING" && expiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return status;
}

function validateAndDecodeSignaturePng(dataUrl: string): Buffer {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new ConsentSignatureInvalidError(
      "Formato de assinatura inválido. Apenas imagens PNG são aceitas.",
    );
  }

  const base64Payload = dataUrl.slice(PNG_DATA_URL_PREFIX.length).replace(/\s+/g, "");
  if (
    base64Payload.length === 0 ||
    base64Payload.length % 4 !== 0 ||
    !BASE64_REGEX.test(base64Payload)
  ) {
    throw new ConsentSignatureInvalidError("Codificação base64 da assinatura é inválida.");
  }

  const decoded = Buffer.from(base64Payload, "base64");
  if (decoded.byteLength === 0) {
    throw new ConsentSignatureInvalidError("A imagem da assinatura está vazia.");
  }

  if (decoded.byteLength > MAX_SIGNATURE_PNG_BYTES) {
    throw new ConsentSignatureInvalidError(
      "A imagem da assinatura excede o limite máximo de 300 KB.",
    );
  }

  if (decoded.byteLength < PNG_MAGIC_BYTES.length) {
    throw new ConsentSignatureInvalidError("A imagem da assinatura não é um PNG válido.");
  }

  for (let i = 0; i < PNG_MAGIC_BYTES.length; i += 1) {
    if (decoded[i] !== PNG_MAGIC_BYTES[i]) {
      throw new ConsentSignatureInvalidError("A imagem da assinatura não é um PNG válido.");
    }
  }

  return decoded;
}

function computeConsentContentHash(payload: {
  readonly consentId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly templateKey: string;
  readonly title: string;
  readonly bodyText: string;
  readonly signerName: string;
  readonly signerCpf: string | null;
  readonly signatureDataUrl: string;
  readonly signedAtIso: string;
}): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

async function loadEffectiveClinicProfile(db: AppDatabase): Promise<ConsentClinicProfile> {
  const defaults = getClinicProfile();
  const [row] = await db
    .select({
      clinicName: clinicSettings.clinicName,
      address: clinicSettings.address,
      city: clinicSettings.city,
      phone: clinicSettings.phone,
      email: clinicSettings.email,
      cnpj: clinicSettings.cnpj,
      cnes: clinicSettings.cnes,
    })
    .from(clinicSettings)
    .where(eq(clinicSettings.id, CLINIC_SETTINGS_DEFAULT_ID))
    .limit(1);

  if (row !== undefined) {
    return {
      clinicName: row.clinicName,
      address: row.address,
      city: row.city,
      phone: row.phone,
      email: row.email,
      cnpj: row.cnpj,
      cnes: row.cnes,
    };
  }

  return {
    clinicName: defaults.name,
    address: defaults.address,
    city: defaults.city,
    phone: defaults.phone ?? null,
    email: defaults.email ?? null,
    cnpj: defaults.cnpj,
    cnes: defaults.cnes ?? null,
  };
}

async function denyAccess(
  db: AppDatabase,
  actor: AuthActor,
  params: {
    readonly resource: "medical_documents" | "psychology_documents";
    readonly action: "create" | "read" | "export";
    readonly resourceId?: string | null;
    readonly patientId?: string | null;
    readonly reason: string;
    readonly userMessagePtBr: string;
    readonly clientMeta?: RequestClientMetadata | undefined;
  },
): Promise<never> {
  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "ACCESS_DENIED",
    resourceType: "consent_term",
    resourceId: params.resourceId ?? null,
    patientId: params.patientId ?? null,
    ipAddress: params.clientMeta?.ipAddress ?? null,
    userAgent: params.clientMeta?.userAgent ?? null,
    metadata: {
      reason: params.reason,
      resource: params.resource,
      action: params.action,
    },
  });

  throw new AuthorizationError({
    actorId: actor.userId,
    resource: params.resource,
    action: params.action,
    message: params.reason,
    userMessagePtBr: params.userMessagePtBr,
  });
}

/**
 * Lists consent terms for a patient (optionally filtered by encounter).
 * Restricted to active clinical roles (`DOCTOR` w/ CRM, `PSYCHOLOGIST` w/ CRP).
 * Strictly isolates `PSICOLOGIA_CONTRATO_SIGILO` to the owning CRP `PSYCHOLOGIST`.
 */
export async function listPatientConsents(
  actor: AuthActor,
  rawFilter: ListPatientConsentsFilter,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly ConsentTermSummary[]> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyAccess(db, actor, {
      resource: "medical_documents",
      action: "read",
      reason: "Non-clinical actor attempted to list patient consent terms",
      userMessagePtBr: "Acesso restrito a profissionais clínicos habilitados.",
      clientMeta,
    });
  }

  const filter = listPatientConsentsFilterSchema.parse(rawFilter);

  const conditions = [eq(consentTerms.patientId, filter.patientId)];
  if (filter.encounterId !== undefined) {
    conditions.push(eq(consentTerms.encounterId, filter.encounterId));
  }

  // Strict CFP/CRP isolation at SQL level
  if (isDoctor && isPsychologist && actor.professionalId !== null) {
    const scopeCondition = or(
      ne(consentTerms.templateKey, PSYCHOLOGY_CONSENT_TEMPLATE_KEY),
      and(
        eq(consentTerms.templateKey, PSYCHOLOGY_CONSENT_TEMPLATE_KEY),
        eq(consentTerms.professionalId, actor.professionalId),
      ),
    );
    if (scopeCondition !== undefined) {
      conditions.push(scopeCondition);
    }
  } else if (isPsychologist && actor.professionalId !== null) {
    conditions.push(eq(consentTerms.professionalId, actor.professionalId));
  } else {
    conditions.push(ne(consentTerms.templateKey, PSYCHOLOGY_CONSENT_TEMPLATE_KEY));
  }

  const rows = await db
    .select({
      id: consentTerms.id,
      patientId: consentTerms.patientId,
      encounterId: consentTerms.encounterId,
      professionalId: consentTerms.professionalId,
      professionalName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      templateKey: consentTerms.templateKey,
      title: consentTerms.title,
      status: consentTerms.status,
      signerName: consentTerms.signerName,
      signerCpf: consentTerms.signerCpf,
      contentHash: consentTerms.contentHash,
      expiresAt: consentTerms.expiresAt,
      signedAt: consentTerms.signedAt,
      createdAt: consentTerms.createdAt,
    })
    .from(consentTerms)
    .innerJoin(professionals, eq(consentTerms.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(and(...conditions))
    .orderBy(desc(consentTerms.createdAt));

  const now = new Date();
  return rows.map((row) => ({
    id: row.id,
    patientId: row.patientId,
    encounterId: row.encounterId,
    professionalId: row.professionalId,
    professionalName: row.professionalName,
    councilLabel: formatCouncilRegistration(row.councilType, row.councilNumber, row.councilUf),
    templateKey: row.templateKey,
    title: row.title,
    status: computeEffectiveStatus(row.status, row.expiresAt, now),
    signerName: row.signerName,
    signerCpf: row.signerCpf,
    contentHash: row.contentHash,
    expiresAt: row.expiresAt,
    signedAt: row.signedAt,
    createdAt: row.createdAt,
  }));
}

/**
 * Creates a pending TCLE consent term with a single-use 256-bit base64url token
 * (persisting only its SHA-256 hash), 24h expiry, and fail-closed `CONSENT_TERM_CREATED` audit log.
 */
export async function createConsentTerm(
  actor: AuthActor,
  rawInput: CreateConsentTermInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<CreatedConsentTermResult> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyAccess(db, actor, {
      resource: "medical_documents",
      action: "create",
      reason: "Non-clinical actor attempted to create a consent term",
      userMessagePtBr: "Apenas profissionais clínicos habilitados podem emitir termos de consentimento.",
      clientMeta,
    });
  }

  const parsed = createConsentTermSchema.parse(rawInput);

  if (isPsychologyConsentTemplateKey(parsed.templateKey) && !isPsychologist) {
    await denyAccess(db, actor, {
      resource: "psychology_documents",
      action: "create",
      patientId: parsed.patientId,
      reason: "Non-psychologist actor attempted to create isolated psychology consent term",
      userMessagePtBr:
        "Apenas psicólogos com registro CRP ativo podem emitir o termo de contrato terapêutico e sigilo.",
      clientMeta,
    });
  }

  const professionalId = actor.professionalId;
  if (professionalId === null || professionalId.trim().length === 0) {
    return await denyAccess(db, actor, {
      resource: "medical_documents",
      action: "create",
      patientId: parsed.patientId,
      reason: "Actor missing professionalId for consent term creation",
      userMessagePtBr: "Cadastro profissional incompleto para emissão de termo de consentimento.",
      clientMeta,
    });
  }

  // Verify patient exists
  const [patientRow] = await db
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, parsed.patientId))
    .limit(1);

  if (patientRow === undefined) {
    throw new ConsentTermNotFoundError("Paciente não encontrado.");
  }

  // Verify encounter if provided
  const encounterId = parsed.encounterId ?? null;
  if (encounterId !== null) {
    const [encounterRow] = await db
      .select({ id: encounters.id, patientId: encounters.patientId })
      .from(encounters)
      .where(eq(encounters.id, encounterId))
      .limit(1);

    if (encounterRow === undefined) {
      throw new ConsentTermNotFoundError("Atendimento não encontrado.");
    }

    if (encounterRow.patientId !== parsed.patientId) {
      throw new ConsentTermConflictError(
        "CONSENT_ENCOUNTER_MISMATCH",
        "O atendimento informado não pertence ao paciente selecionado.",
      );
    }
  }

  // Fetch professional display details for response summary
  const [profRow] = await db
    .select({
      fullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(professionals.id, professionalId))
    .limit(1);

  if (profRow === undefined) {
    throw new ConsentTermNotFoundError("Profissional responsável não encontrado.");
  }

  const id = generateUuidV7();
  const token = generateRawConsentToken();
  const tokenHash = hashConsentToken(token);
  const expiresAt = new Date(Date.now() + CONSENT_EXPIRY_MS);

  const created = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(consentTerms)
      .values({
        id,
        patientId: parsed.patientId,
        encounterId,
        professionalId,
        templateKey: parsed.templateKey,
        title: parsed.title,
        bodyText: parsed.bodyText,
        tokenHash,
        status: "PENDING",
        expiresAt,
      })
      .returning();

    if (inserted === undefined) {
      throw new Error("Consent term insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CONSENT_TERM_CREATED",
      resourceType: "consent_term",
      resourceId: inserted.id,
      patientId: inserted.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        templateKey: inserted.templateKey,
        hasEncounter: inserted.encounterId !== null,
      },
    });

    return inserted;
  });

  return {
    consent: {
      id: created.id,
      patientId: created.patientId,
      encounterId: created.encounterId,
      professionalId: created.professionalId,
      professionalName: profRow.fullName,
      councilLabel: formatCouncilRegistration(
        profRow.councilType,
        profRow.councilNumber,
        profRow.councilUf,
      ),
      templateKey: created.templateKey,
      title: created.title,
      status: created.status,
      signerName: created.signerName,
      signerCpf: created.signerCpf,
      contentHash: created.contentHash,
      expiresAt: created.expiresAt,
      signedAt: created.signedAt,
      createdAt: created.createdAt,
    },
    token,
    path: `/termo/${token}`,
  };
}

/**
 * Public check validating a TCLE signature link token and returning safe display metadata.
 * Throws 404 when unknown/malformed, or 410 when already signed or expired.
 */
export async function getPublicConsentByToken(
  rawToken: string,
  db: AppDatabase = getDb(),
): Promise<PublicConsentMetadata> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new ConsentTermNotFoundError();
  }

  const tokenHash = hashConsentToken(trimmedToken);
  const [row] = await db
    .select({
      id: consentTerms.id,
      title: consentTerms.title,
      bodyText: consentTerms.bodyText,
      status: consentTerms.status,
      expiresAt: consentTerms.expiresAt,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      professionalName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
    })
    .from(consentTerms)
    .innerJoin(patients, eq(consentTerms.patientId, patients.id))
    .innerJoin(professionals, eq(consentTerms.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(consentTerms.tokenHash, tokenHash))
    .limit(1);

  if (row === undefined) {
    throw new ConsentTermNotFoundError();
  }

  if (row.status === "SIGNED") {
    throw new ConsentTermGoneError("SIGNED");
  }

  if (row.status === "EXPIRED" || row.expiresAt.getTime() <= Date.now()) {
    throw new ConsentTermGoneError("EXPIRED");
  }

  const clinic = await loadEffectiveClinicProfile(db);
  const socialName = row.patientSocialName?.trim() ?? "";
  const patientDisplayName = socialName.length > 0 ? socialName : row.patientFullName.trim();

  return {
    id: row.id,
    clinicName: clinic.clinicName,
    title: row.title,
    bodyText: row.bodyText,
    patientDisplayName,
    professionalName: row.professionalName,
    councilLabel: formatCouncilRegistration(row.councilType, row.councilNumber, row.councilUf),
    expiresAt: row.expiresAt,
  };
}

/**
 * Publicly signs a pending TCLE consent term with a touch-drawn PNG signature.
 * Locks the row `FOR UPDATE`, rejects replays/expired tokens with 410, computes
 * SHA-256 `contentHash`, and writes a fail-closed `CONSENT_TERM_SIGNED` audit event.
 */
export async function signPublicConsentByToken(
  rawToken: string,
  rawInput: SignPublicConsentInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<SignedConsentResult> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new ConsentTermNotFoundError();
  }

  const parsed = signPublicConsentSchema.parse(rawInput);
  validateAndDecodeSignaturePng(parsed.signatureDataUrl);

  const tokenHash = hashConsentToken(trimmedToken);

  return db.transaction(async (tx) => {
    const [consent] = await tx
      .select()
      .from(consentTerms)
      .where(eq(consentTerms.tokenHash, tokenHash))
      .for("update")
      .limit(1);

    if (consent === undefined) {
      throw new ConsentTermNotFoundError();
    }

    if (consent.status === "SIGNED") {
      throw new ConsentTermGoneError("SIGNED");
    }

    const now = new Date();
    if (consent.status === "EXPIRED" || consent.expiresAt.getTime() <= now.getTime()) {
      throw new ConsentTermGoneError("EXPIRED");
    }

    const contentHash = computeConsentContentHash({
      consentId: consent.id,
      patientId: consent.patientId,
      professionalId: consent.professionalId,
      templateKey: consent.templateKey,
      title: consent.title,
      bodyText: consent.bodyText,
      signerName: parsed.signerName,
      signerCpf: parsed.signerCpf,
      signatureDataUrl: parsed.signatureDataUrl,
      signedAtIso: now.toISOString(),
    });

    await tx
      .update(consentTerms)
      .set({
        status: "SIGNED",
        signedAt: now,
        signerName: parsed.signerName,
        signerCpf: parsed.signerCpf,
        signatureDataUrl: parsed.signatureDataUrl,
        signerIp: clientMeta.ipAddress,
        contentHash,
      })
      .where(eq(consentTerms.id, consent.id));

    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "PATIENT_PUBLIC",
      action: "CONSENT_TERM_SIGNED",
      resourceType: "consent_term",
      resourceId: consent.id,
      patientId: consent.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        templateKey: consent.templateKey,
        contentHash,
        hasSignerCpf: parsed.signerCpf !== null,
      },
    });

    return {
      id: consent.id,
      status: "SIGNED",
      signedAt: now,
      contentHash,
    };
  });
}

/**
 * Renders the branded Clínica Chang TCLE PDF with embedded patient PNG signature.
 * Enforces RBAC (including strict CRP isolation for `PSICOLOGIA_CONTRATO_SIGILO`),
 * requires `status === 'SIGNED'` (409 otherwise), and records `CONSENT_TERM_EXPORTED`.
 */
export async function renderConsentTermPdf(
  actor: AuthActor,
  rawConsentId: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<RenderedConsentPdf> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyAccess(db, actor, {
      resource: "medical_documents",
      action: "export",
      reason: "Non-clinical actor attempted to export consent term PDF",
      userMessagePtBr: "Acesso restrito a profissionais clínicos habilitados.",
      clientMeta,
    });
  }

  const consentId = consentIdParamSchema.parse(rawConsentId);

  const [row] = await db
    .select({
      id: consentTerms.id,
      patientId: consentTerms.patientId,
      professionalId: consentTerms.professionalId,
      templateKey: consentTerms.templateKey,
      title: consentTerms.title,
      bodyText: consentTerms.bodyText,
      status: consentTerms.status,
      signatureDataUrl: consentTerms.signatureDataUrl,
      signerName: consentTerms.signerName,
      signerCpf: consentTerms.signerCpf,
      signerIp: consentTerms.signerIp,
      contentHash: consentTerms.contentHash,
      signedAt: consentTerms.signedAt,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      patientCpf: patients.cpf,
      patientBirthDate: patients.birthDate,
      professionalName: users.fullName,
      signatureTitlePt: professionals.signatureTitlePt,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      rqeNumber: professionals.rqeNumber,
    })
    .from(consentTerms)
    .innerJoin(patients, eq(consentTerms.patientId, patients.id))
    .innerJoin(professionals, eq(consentTerms.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(consentTerms.id, consentId))
    .limit(1);

  if (row === undefined) {
    throw new ConsentTermNotFoundError();
  }

  if (isPsychologyConsentTemplateKey(row.templateKey)) {
    if (!canAccessPsychologyRecord(actor, row.professionalId)) {
      await denyAccess(db, actor, {
        resource: "psychology_documents",
        action: "export",
        resourceId: row.id,
        patientId: row.patientId,
        reason: "Actor denied export of isolated psychology consent term",
        userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
        clientMeta,
      });
    }
  } else if (!isDoctor && actor.professionalId !== row.professionalId) {
    await denyAccess(db, actor, {
      resource: "medical_documents",
      action: "export",
      resourceId: row.id,
      patientId: row.patientId,
      reason: "Actor denied export of medical consent term",
      userMessagePtBr: "Acesso negado para exportar este termo de consentimento.",
      clientMeta,
    });
  }

  if (
    row.status !== "SIGNED" ||
    row.signatureDataUrl === null ||
    row.signedAt === null ||
    row.signerName === null ||
    row.contentHash === null
  ) {
    throw new ConsentTermConflictError(
      "CONSENT_TERM_NOT_SIGNED",
      "O termo de consentimento ainda não foi assinado pelo paciente.",
    );
  }

  const clinic = await loadEffectiveClinicProfile(db);
  const bytes = await renderConsentTermPdfBytes({
    consentId: row.id,
    templateKey: row.templateKey,
    title: row.title,
    bodyText: row.bodyText,
    signerName: row.signerName,
    signerCpf: row.signerCpf,
    signerIp: row.signerIp,
    signatureDataUrl: row.signatureDataUrl,
    contentHash: row.contentHash,
    signedAt: row.signedAt,
    patient: {
      fullName: row.patientFullName,
      socialName: row.patientSocialName,
      cpf: row.patientCpf,
      birthDate: row.patientBirthDate,
    },
    professional: {
      fullName: row.professionalName,
      signatureTitlePt: row.signatureTitlePt,
      councilType: row.councilType,
      councilNumber: row.councilNumber,
      councilUf: row.councilUf,
      rqeNumber: row.rqeNumber,
    },
    clinic,
  });

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "CONSENT_TERM_EXPORTED",
    resourceType: "consent_term",
    resourceId: row.id,
    patientId: row.patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      templateKey: row.templateKey,
      contentHash: row.contentHash,
    },
  });

  return {
    bytes,
    mimeType: "application/pdf",
    fileName: `tcle-${row.id.slice(0, 8)}.pdf`,
  };
}
