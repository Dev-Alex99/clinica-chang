import { and, eq, gt, sql } from "drizzle-orm";
import { auditLogs, consentTerms } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { canAccessPsychologyRecord } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { denyConsentAccess, isDoctorWithCrm, isPsychologistWithCrp, openConsentChart } from "./consent-access";
import { ConsentTermConflictError, ConsentTermNotFoundError } from "./consent-errors";
import { issuePendingConsentTerm } from "./consent-issuance";
import type { CreatedConsentTermResult } from "./consent-issuance";
import { consentIdParamSchema } from "./consent-service";
import { resolveConsentTermListStatus } from "./consent-term-status";
import { isPsychologyConsentTemplateKey } from "./tcle-templates";

const NOT_BLOCKED_MESSAGE =
  "Só é possível gerar um novo link para termos bloqueados por tentativas inválidas.";

/**
 * Runs in the reissue's insert transaction with the blocked term locked (`FOR UPDATE`), so
 * two concurrent reissues are serialized: the second sees the first one's successor.
 */
async function assertReissuable(tx: TenantTx, previousId: string, patientId: string): Promise<void> {
  const [locked] = await tx
    .select({
      status: consentTerms.status,
      expiresAt: consentTerms.expiresAt,
      failedSignAttempts: consentTerms.failedSignAttempts,
    })
    .from(consentTerms)
    .where(eq(consentTerms.id, previousId))
    .for("update")
    .limit(1);
  if (locked === undefined || resolveConsentTermListStatus(locked, new Date()) !== "BLOCKED") {
    throw new ConsentTermConflictError("CONSENT_TERM_NOT_BLOCKED", NOT_BLOCKED_MESSAGE);
  }
  const [pendingSuccessor] = await tx
    .select({ id: consentTerms.id })
    .from(auditLogs)
    .innerJoin(consentTerms, eq(consentTerms.id, auditLogs.resourceId))
    .where(
      and(
        eq(auditLogs.action, "CONSENT_TERM_REISSUED"),
        eq(auditLogs.patientId, patientId),
        sql`${auditLogs.metadata} ->> 'previousConsentId' = ${previousId}`,
        eq(consentTerms.status, "PENDING"),
        gt(consentTerms.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (pendingSuccessor !== undefined) {
    throw new ConsentTermConflictError(
      "CONSENT_TERM_ALREADY_REISSUED",
      "Já existe um novo link pendente para este termo. Use o link gerado ou aguarde a expiração.",
    );
  }
}

/**
 * Issues a new signing link for a TCLE blocked by failed identity checks.
 *
 * The blocked term is left untouched as the record of the failed attempts; a new `PENDING`
 * term with the same patient, encounter, template, title and text is created for the acting
 * professional, audited as `CONSENT_TERM_REISSUED` with the blocked term's id. Only blocked
 * terms can be reissued (409 otherwise), and only while no earlier reissue of the same term is
 * still pending (409 `CONSENT_TERM_ALREADY_REISSUED`); access follows the PDF export rules,
 * including the CRP isolation of `PSICOLOGIA_CONTRATO_SIGILO`.
 */
export async function reissueConsentTerm(
  scope: TenantScope,
  actor: AuthActor,
  rawConsentId: string,
  clientMeta: RequestClientMetadata,
): Promise<CreatedConsentTermResult> {
  const isDoctor = isDoctorWithCrm(actor);
  const isPsychologist = isPsychologistWithCrp(actor);

  if (!isDoctor && !isPsychologist) {
    await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "create",
      reason: "Non-clinical actor attempted to reissue a consent term",
      userMessagePtBr:
        "Apenas profissionais clínicos habilitados podem emitir termos de consentimento.",
      clientMeta,
    });
  }

  const consentId = consentIdParamSchema.parse(rawConsentId);
  const [previous] = await scope.run((tx) =>
    tx
      .select({
        id: consentTerms.id,
        patientId: consentTerms.patientId,
        encounterId: consentTerms.encounterId,
        professionalId: consentTerms.professionalId,
        templateKey: consentTerms.templateKey,
        title: consentTerms.title,
        bodyText: consentTerms.bodyText,
        status: consentTerms.status,
        expiresAt: consentTerms.expiresAt,
        failedSignAttempts: consentTerms.failedSignAttempts,
      })
      .from(consentTerms)
      .where(eq(consentTerms.id, consentId))
      .limit(1),
  );

  if (previous === undefined) {
    throw new ConsentTermNotFoundError();
  }

  if (isPsychologyConsentTemplateKey(previous.templateKey)) {
    if (!canAccessPsychologyRecord(actor, previous.professionalId)) {
      await denyConsentAccess(scope, actor, {
        resource: "psychology_documents",
        action: "create",
        resourceId: previous.id,
        patientId: previous.patientId,
        reason: "Actor denied reissue of isolated psychology consent term",
        userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
        clientMeta,
      });
    }
  } else if (!isDoctor && actor.professionalId !== previous.professionalId) {
    await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "create",
      resourceId: previous.id,
      patientId: previous.patientId,
      reason: "Actor denied reissue of medical consent term",
      userMessagePtBr: "Acesso negado para gerar novo link deste termo de consentimento.",
      clientMeta,
    });
  }

  await scope.run((tx) => openConsentChart(tx, actor, previous));

  if (resolveConsentTermListStatus(previous, new Date()) !== "BLOCKED") {
    throw new ConsentTermConflictError("CONSENT_TERM_NOT_BLOCKED", NOT_BLOCKED_MESSAGE);
  }

  const professionalId = actor.professionalId;
  if (professionalId === null) {
    return await denyConsentAccess(scope, actor, {
      resource: "medical_documents",
      action: "create",
      resourceId: previous.id,
      patientId: previous.patientId,
      reason: "Actor missing professionalId for consent term reissue",
      userMessagePtBr: "Cadastro profissional incompleto para emissão de termo de consentimento.",
      clientMeta,
    });
  }

  return scope.run(async (tx) => {
    await assertReissuable(tx, previous.id, previous.patientId);
    return issuePendingConsentTerm(
      tx,
      actor,
      {
        patientId: previous.patientId,
        encounterId: previous.encounterId,
        professionalId,
        templateKey: previous.templateKey,
        title: previous.title,
        bodyText: previous.bodyText,
      },
      { action: "CONSENT_TERM_REISSUED", previousConsentId: previous.id },
      clientMeta,
    );
  });
}
