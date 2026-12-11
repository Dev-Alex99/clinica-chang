import { and, desc, eq, gt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import {
  consentTerms,
  encounters,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { canAccessPsychologyRecord } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding, toClinicContactBlock } from "@/lib/clinic/clinic-branding";
import {
  denyConsentAccess,
  isDoctorWithCrm,
  isPsychologistWithCrp,
  openConsentChart,
  resolveActorRole,
} from "./consent-access";
import {
  ConsentTermConflictError,
  ConsentTermGoneError,
  ConsentTermNotFoundError,
} from "./consent-errors";
import { hashConsentToken, issuePendingConsentTerm } from "./consent-issuance";
import type { ConsentTermSummary, CreatedConsentTermResult } from "./consent-issuance";
import {
  formatCouncilRegistration,
  renderConsentTermPdfBytes,
  type ConsentClinicProfile,
} from "./consent-pdf";
import { MAX_FAILED_SIGN_ATTEMPTS, resolveConsentTermListStatus } from "./consent-term-status";
import {
  isPsychologyConsentTemplateKey,
  PSYCHOLOGY_CONSENT_TEMPLATE_KEY,
} from "./tcle-templates";

export {
  ConsentSignatureInvalidError,
  ConsentTermConflictError,
  ConsentTermGoneError,
  ConsentTermNotFoundError,
  type ConsentTermGoneReason,
} from "./consent-errors";
export { hashConsentToken };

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

export type { ConsentTermSummary, CreatedConsentTermResult } from "./consent-issuance";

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

export interface RenderedConsentPdf {
  readonly bytes: Uint8Array;
  readonly mimeType: "application/pdf";
  readonly fileName: string;
}

async function loadEffectiveClinicProfile(tx: TenantTx): Promise<ConsentClinicProfile> {
  return toClinicContactBlock(await getClinicBranding(tx));
}

/**
 * Lists consent terms for a patient (optionally filtered by encounter).
 * Restricted to active clinical roles (`DOCTOR` w/ CRM, `PSYCHOLOGIST` w/ CRP).
 * Strictly isolates `PSICOLOGIA_CONTRATO_SIGILO` to the owning CRP `PSYCHOLOGIST`.
 */
export async function listPatientConsents(
  scope: TenantScope,
  actor: AuthActor,
  rawFilter: ListPatientConsentsFilter,
  clientMeta?: RequestClientMetadata,
): Promise<readonly ConsentTermSummary[]> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyConsentAccess(scope, actor, {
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

  const successor = alias(consentTerms, "successor");
  const rows = await scope.run(async (tx) => {
    // A patient of another clinic does not exist here: 404, not an empty list (spec 02, D4).
    const [patientRow] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, filter.patientId))
      .limit(1);
    if (patientRow === undefined) {
      throw new ConsentTermNotFoundError("Paciente não encontrado.");
    }
    await openConsentChart(tx, actor, { patientId: filter.patientId, templateKey: null });
    return tx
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
        failedSignAttempts: consentTerms.failedSignAttempts,
        signerName: consentTerms.signerName,
        signerRole: consentTerms.signerRole,
        signerCpf: consentTerms.signerCpf,
        signerIdentityVerified: consentTerms.signerIdentityVerified,
        contentHash: consentTerms.contentHash,
        expiresAt: consentTerms.expiresAt,
        signedAt: consentTerms.signedAt,
        createdAt: consentTerms.createdAt,
        reissuedFromId: consentTerms.reissuedFromId,
        isSuperseded: sql<boolean>`exists (${tx
          .select({ id: successor.id })
          .from(successor)
          .where(
            and(
              eq(successor.reissuedFromId, consentTerms.id),
              // Review N10: a successor whose link expired unsigned no longer stands in for the term,
              // as `assertReissuable` agrees, so "Gerar novo link" comes back.
              or(
                eq(successor.status, "SIGNED"),
                and(eq(successor.status, "PENDING"), gt(successor.expiresAt, sql`now()`)),
              ),
            ),
          )})`,
      })
      .from(consentTerms)
      .innerJoin(professionals, eq(consentTerms.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(and(...conditions))
      .orderBy(desc(consentTerms.createdAt));
  });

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
    status: resolveConsentTermListStatus(row, now),
    signerName: row.signerName,
    signerRole: row.signerRole,
    signerCpf: row.signerCpf,
    signerIdentityVerified: row.signerIdentityVerified,
    contentHash: row.contentHash,
    expiresAt: row.expiresAt,
    signedAt: row.signedAt,
    createdAt: row.createdAt,
    reissuedFromId: row.reissuedFromId,
    isSuperseded: row.isSuperseded,
  }));
}

/**
 * Creates a pending TCLE consent term with a single-use 256-bit base64url token
 * (persisting only its SHA-256 hash), 24h expiry, and fail-closed `CONSENT_TERM_CREATED` audit log.
 */
export async function createConsentTerm(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateConsentTermInput,
  clientMeta: RequestClientMetadata,
): Promise<CreatedConsentTermResult> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "create",
      reason: "Non-clinical actor attempted to create a consent term",
      userMessagePtBr: "Apenas profissionais clínicos habilitados podem emitir termos de consentimento.",
      clientMeta,
    });
  }

  const parsed = createConsentTermSchema.parse(rawInput);

  if (isPsychologyConsentTemplateKey(parsed.templateKey) && !isPsychologist) {
    await denyConsentAccess(scope, actor, {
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
    return await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "create",
      patientId: parsed.patientId,
      reason: "Actor missing professionalId for consent term creation",
      userMessagePtBr: "Cadastro profissional incompleto para emissão de termo de consentimento.",
      clientMeta,
    });
  }

  return scope.run(async (tx) => {
    // Verify patient exists
    const [patientRow] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, parsed.patientId))
      .limit(1);

    if (patientRow === undefined) {
      throw new ConsentTermNotFoundError("Paciente não encontrado.");
    }
    await openConsentChart(tx, actor, parsed);

    // Verify encounter if provided
    const encounterId = parsed.encounterId ?? null;
    if (encounterId !== null) {
      const [encounterRow] = await tx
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

    return issuePendingConsentTerm(
      tx,
      actor,
      {
        patientId: parsed.patientId,
        encounterId,
        professionalId,
        templateKey: parsed.templateKey,
        title: parsed.title,
        bodyText: parsed.bodyText,
      },
      { action: "CONSENT_TERM_CREATED" },
      clientMeta,
    );
  });
}

/**
 * Scope of the clinic that issued a TCLE signing token (`locate_clinic_by_consent_token`). The
 * public route has no session: the link alone decides the clinic. An unknown token, or one of a
 * suspended clinic, is the same 404 as a malformed one. `database` is the connection pool to use
 * (tests pass the app-role pool).
 */
export async function scopeOfConsentToken(tokenHash: string, database?: AppDatabase): Promise<TenantScope> {
  const scope = await locateTenantScope("consentToken", tokenHash, database);
  if (scope === null) {
    throw new ConsentTermNotFoundError();
  }
  return scope;
}

/**
 * Public check validating a TCLE signature link token and returning safe display metadata of the
 * clinic that issued it. Throws 404 when unknown/malformed, or 410 when already signed or expired.
 */
export async function getPublicConsentByToken(
  rawToken: string,
  database?: AppDatabase,
): Promise<PublicConsentMetadata> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new ConsentTermNotFoundError();
  }

  const tokenHash = hashConsentToken(trimmedToken);
  const scope = await scopeOfConsentToken(tokenHash, database);

  return scope.run(async (tx) => {
    const [row] = await tx
      .select({
        id: consentTerms.id,
        title: consentTerms.title,
        bodyText: consentTerms.bodyText,
        status: consentTerms.status,
        expiresAt: consentTerms.expiresAt,
        failedSignAttempts: consentTerms.failedSignAttempts,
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

    if (row.failedSignAttempts >= MAX_FAILED_SIGN_ATTEMPTS) {
      throw new ConsentTermGoneError("BLOCKED");
    }

    const clinic = await loadEffectiveClinicProfile(tx);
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
  });
}

/**
 * Renders the branded Clínica Chang TCLE PDF with embedded patient PNG signature.
 * Enforces RBAC (including strict CRP isolation for `PSICOLOGIA_CONTRATO_SIGILO`),
 * requires `status === 'SIGNED'` (409 otherwise), and records `CONSENT_TERM_EXPORTED`.
 */
export async function renderConsentTermPdf(
  scope: TenantScope,
  actor: AuthActor,
  rawConsentId: string,
  clientMeta: RequestClientMetadata,
): Promise<RenderedConsentPdf> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "export",
      reason: "Non-clinical actor attempted to export consent term PDF",
      userMessagePtBr: "Acesso restrito a profissionais clínicos habilitados.",
      clientMeta,
    });
  }

  const consentId = consentIdParamSchema.parse(rawConsentId);

  const row = await scope.run(async (tx) => {
    const consent = await loadSignedConsentForExport(tx, consentId);
    if (consent !== undefined) {
      await openConsentChart(tx, actor, consent);
    }
    return consent;
  });

  if (row === undefined) {
    throw new ConsentTermNotFoundError();
  }

  if (isPsychologyConsentTemplateKey(row.templateKey)) {
    if (!canAccessPsychologyRecord(actor, row.professionalId)) {
      await denyConsentAccess(scope, actor, {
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
    await denyConsentAccess(scope, actor, {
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
  const { signatureDataUrl, signedAt, signerName, contentHash } = row;

  return scope.run(async (tx) => {
    const clinic = await loadEffectiveClinicProfile(tx);
    const bytes = await renderConsentTermPdfBytes({
      consentId: row.id,
      templateKey: row.templateKey,
      title: row.title,
      bodyText: row.bodyText,
      signerName,
      signerRole: row.signerRole,
      signerCpf: row.signerCpf,
      signerIdentityVerified: row.signerIdentityVerified,
      signerIp: row.signerIp,
      signatureDataUrl,
      contentHash,
      signedAt,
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

    await recordAuditEvent(tx, {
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
        contentHash,
      },
    });

    return {
      bytes,
      mimeType: "application/pdf",
      fileName: `tcle-${row.id.slice(0, 8)}.pdf`,
    };
  });
}

async function loadSignedConsentForExport(tx: TenantTx, consentId: string) {
  const [row] = await tx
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
      signerRole: consentTerms.signerRole,
      signerCpf: consentTerms.signerCpf,
      signerIdentityVerified: consentTerms.signerIdentityVerified,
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
  return row;
}
