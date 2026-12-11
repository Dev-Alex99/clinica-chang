import { and, desc, eq, gt, inArray, isNull, ne, notExists, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  clinicalRecords,
  consentTerms,
  encounters,
  examOrders,
  internalReferrals,
  patients,
  professionalSpecialties,
  professionals,
  users,
} from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import {
  examOrderHasAbnormalValues,
  examOrderHasCriticalValues,
} from "@/lib/clinical/exam-result-entry";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  isDoctorWithCrm,
  isPsychologistWithCrp,
  resolveActorRole,
} from "@/lib/consents/consent-access";
import { MAX_FAILED_SIGN_ATTEMPTS } from "@/lib/consents/consent-term-status";
import { PSYCHOLOGY_CONSENT_TEMPLATE_KEY } from "@/lib/consents/tcle-templates";
import { patientDisplayName } from "@/lib/patients/patient-display-name";
import { selectUnsignedPsychologySessions } from "@/lib/psychology/psychology-inbox";
import { countInboxItems } from "./inbox-items";
import type { InboxCountSummary, InboxItem, ProfessionalInbox } from "./inbox-items";

/** Referrals still waiting for the professional they were sent to. */
const OPEN_REFERRAL_STATUSES = ["PENDING", "ENQUEUED", "SCHEDULED"] as const;

/**
 * Whose inbox the actor opens (spec 03, D6/D13). A professional profile has one council, so the
 * domain follows it: a CRM doctor gets the medical inbox, a CRP psychologist the psychology one,
 * and the two never mix. Anyone else (reception, administration without a CRM) is refused.
 */
type InboxOwner =
  | { readonly domain: "MEDICAL"; readonly professionalId: string }
  | { readonly domain: "PSYCHOLOGY"; readonly professionalId: string };

function resolveInboxOwner(actor: AuthActor): InboxOwner {
  if (actor.professionalId !== null) {
    if (isPsychologistWithCrp(actor)) {
      return { domain: "PSYCHOLOGY", professionalId: actor.professionalId };
    }
    if (isDoctorWithCrm(actor)) {
      return { domain: "MEDICAL", professionalId: actor.professionalId };
    }
  }
  throw new AuthorizationError({
    actorId: actor.userId,
    resource: "clinical_records",
    action: "read",
    userMessagePtBr: "Apenas médicos e psicólogos têm bandeja de pendências.",
  });
}

async function selectUnsignedDrafts(tx: TenantTx, professionalId: string): Promise<InboxItem[]> {
  const rows = await tx
    .select({
      encounterId: clinicalRecords.encounterId,
      patientId: clinicalRecords.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      encounterDate: encounters.checkedInAt,
    })
    .from(clinicalRecords)
    .innerJoin(encounters, eq(encounters.id, clinicalRecords.encounterId))
    .innerJoin(patients, eq(patients.id, clinicalRecords.patientId))
    .where(
      and(eq(clinicalRecords.professionalId, professionalId), eq(clinicalRecords.status, "DRAFT")),
    )
    .orderBy(desc(encounters.checkedInAt));
  return rows.map((row) => ({
    kind: "UNSIGNED_DRAFT",
    encounterId: row.encounterId,
    patientId: row.patientId,
    patientDisplayName: patientDisplayName(row.patientFullName, row.patientSocialName),
    encounterDate: row.encounterDate.toISOString(),
  }));
}

async function selectUnsignedPsychologyDrafts(
  tx: TenantTx,
  psychologistId: string,
): Promise<InboxItem[]> {
  const sessions = await selectUnsignedPsychologySessions(tx, psychologistId);
  return sessions.map((session) => ({
    kind: "UNSIGNED_PSYCHOLOGY_DRAFT",
    encounterId: session.encounterId,
    patientId: session.patientId,
    patientDisplayName: patientDisplayName(session.patientFullName, session.patientSocialName),
    encounterDate: session.encounterDate.toISOString(),
  }));
}

async function selectExamResultsToReview(
  tx: TenantTx,
  professionalId: string,
): Promise<InboxItem[]> {
  const rows = await tx
    .select({
      examOrderId: examOrders.id,
      patientId: examOrders.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      resultDate: examOrders.resultDate,
      updatedAt: examOrders.updatedAt,
      abnormalValues: examOrderHasAbnormalValues(tx),
      criticalValues: examOrderHasCriticalValues(tx),
    })
    .from(examOrders)
    .innerJoin(patients, eq(patients.id, examOrders.patientId))
    .where(
      and(
        eq(examOrders.requestedByProfessionalId, professionalId),
        eq(examOrders.status, "RESULT_RECEIVED"),
      ),
    )
    .orderBy(desc(examOrders.updatedAt));
  return rows.map((row) => ({
    kind: "EXAM_RESULT_TO_REVIEW",
    examOrderId: row.examOrderId,
    patientId: row.patientId,
    patientDisplayName: patientDisplayName(row.patientFullName, row.patientSocialName),
    resultDate: row.resultDate ?? formatDateInClinicTimezone(row.updatedAt),
    abnormalValues: row.abnormalValues,
    criticalValues: row.criticalValues,
  }));
}

/**
 * The professional's own TCLEs still waiting for a signature: `PENDING`, not past their deadline
 * and not replaced by a reissue. A blocked term stays (flagged) until it is reissued, so the
 * professional can send a new link from the inbox.
 */
async function selectPendingConsents(
  tx: TenantTx,
  owner: InboxOwner,
  now: Date,
): Promise<InboxItem[]> {
  const successor = alias(consentTerms, "successor");
  const rows = await tx
    .select({
      consentTermId: consentTerms.id,
      patientId: consentTerms.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      createdAt: consentTerms.createdAt,
      expiresAt: consentTerms.expiresAt,
      failedSignAttempts: consentTerms.failedSignAttempts,
    })
    .from(consentTerms)
    .innerJoin(patients, eq(patients.id, consentTerms.patientId))
    .where(
      and(
        eq(consentTerms.professionalId, owner.professionalId),
        eq(consentTerms.status, "PENDING"),
        gt(consentTerms.expiresAt, now),
        // Defence in depth for D13: a medical inbox never lists the psychology contract.
        owner.domain === "MEDICAL"
          ? ne(consentTerms.templateKey, PSYCHOLOGY_CONSENT_TEMPLATE_KEY)
          : undefined,
        notExists(
          tx
            .select({ id: successor.id })
            .from(successor)
            .where(eq(successor.reissuedFromId, consentTerms.id)),
        ),
      ),
    )
    .orderBy(desc(consentTerms.createdAt));
  return rows.map((row) => ({
    kind: "PENDING_CONSENT",
    consentTermId: row.consentTermId,
    patientId: row.patientId,
    patientDisplayName: patientDisplayName(row.patientFullName, row.patientSocialName),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    blocked: row.failedSignAttempts >= MAX_FAILED_SIGN_ATTEMPTS,
  }));
}

/** Open internal referrals sent to the professional, or to one of their specialties with no one named. */
async function selectIncomingReferrals(tx: TenantTx, professionalId: string): Promise<InboxItem[]> {
  const fromProfessional = alias(professionals, "from_professional");
  const fromUser = alias(users, "from_user");
  const mySpecialties = tx
    .select({ specialtyId: professionalSpecialties.specialtyId })
    .from(professionalSpecialties)
    .where(eq(professionalSpecialties.professionalId, professionalId));
  const rows = await tx
    .select({
      referralId: internalReferrals.id,
      patientId: internalReferrals.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      fromProfessionalName: fromUser.fullName,
      createdAt: internalReferrals.createdAt,
    })
    .from(internalReferrals)
    .innerJoin(patients, eq(patients.id, internalReferrals.patientId))
    .innerJoin(fromProfessional, eq(fromProfessional.id, internalReferrals.fromProfessionalId))
    .innerJoin(fromUser, eq(fromUser.id, fromProfessional.userId))
    .where(
      and(
        // Review I8: a RETURN_SUGGESTION is for the reception to schedule, not a referral received.
        eq(internalReferrals.kind, "INTERNAL_REFERRAL"),
        inArray(internalReferrals.status, OPEN_REFERRAL_STATUSES),
        or(
          eq(internalReferrals.targetProfessionalId, professionalId),
          and(
            isNull(internalReferrals.targetProfessionalId),
            inArray(internalReferrals.targetSpecialtyId, mySpecialties),
          ),
        ),
      ),
    )
    .orderBy(desc(internalReferrals.createdAt));
  return rows.map((row) => ({
    kind: "INCOMING_REFERRAL",
    referralId: row.referralId,
    patientId: row.patientId,
    patientDisplayName: patientDisplayName(row.patientFullName, row.patientSocialName),
    fromProfessionalName: row.fromProfessionalName,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function selectInboxItems(tx: TenantTx, owner: InboxOwner, now: Date): Promise<InboxItem[]> {
  if (owner.domain === "PSYCHOLOGY") {
    const drafts = await selectUnsignedPsychologyDrafts(tx, owner.professionalId);
    const consents = await selectPendingConsents(tx, owner, now);
    const referrals = await selectIncomingReferrals(tx, owner.professionalId);
    return [...drafts, ...consents, ...referrals];
  }
  const drafts = await selectUnsignedDrafts(tx, owner.professionalId);
  const results = await selectExamResultsToReview(tx, owner.professionalId);
  const consents = await selectPendingConsents(tx, owner, now);
  const referrals = await selectIncomingReferrals(tx, owner.professionalId);
  return [...drafts, ...results, ...consents, ...referrals];
}

/**
 * The professional's inbox (spec 03, D6): unsigned drafts, exam results to review, TCLEs waiting
 * for a signature and incoming referrals for a doctor; unsigned sessions, TCLEs and referrals for a
 * psychologist. Metadata only. Audits `PROFESSIONAL_INBOX_VIEWED` with the counts per kind, in the
 * same transaction as the read.
 */
export async function getProfessionalInbox(
  scope: TenantScope,
  actor: AuthActor,
  clientMeta?: RequestClientMetadata,
  now: Date = new Date(),
): Promise<ProfessionalInbox> {
  const owner = resolveInboxOwner(actor);
  return scope.run(async (tx) => {
    const items = await selectInboxItems(tx, owner, now);
    const { counts, total } = countInboxItems(items);
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PROFESSIONAL_INBOX_VIEWED",
      resourceType: "professional_inbox",
      resourceId: null,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { counts, total },
    });
    return { items, counts, total };
  });
}

/**
 * The counts of {@link getProfessionalInbox}, for the badge in the navigation. Returns no patient
 * and no id, so it reads nothing to audit.
 */
export async function countProfessionalInbox(
  scope: TenantScope,
  actor: AuthActor,
  now: Date = new Date(),
): Promise<InboxCountSummary> {
  const owner = resolveInboxOwner(actor);
  return scope.run(async (tx) => countInboxItems(await selectInboxItems(tx, owner, now)));
}
