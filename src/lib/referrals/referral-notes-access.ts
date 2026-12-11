import type { TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { canAccessResource } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { resolveChartAccess } from "@/lib/clinical/chart-access";
import type { InternalReferralItem } from "./referral-service";

/**
 * The referral list with each note kept only where its reader may see it, and the disclosure
 * audited in the same transaction (review P1).
 */
export async function discloseReferralNotes(
  tx: TenantTx,
  actor: AuthActor,
  items: readonly InternalReferralItem[],
  now: Date,
  clientMeta?: RequestClientMetadata,
): Promise<readonly InternalReferralItem[]> {
  const visible = await withReadableNotes(tx, actor, items, now);
  await auditReferralNotesRead(tx, actor, visible, clientMeta);
  return visible;
}

/**
 * Free-text notes are clinical content (docs/03; review P1): reception and administration only
 * see specialty and timeframe. A note reaches the author and the targeted professional, and a
 * physician reading a physician-authored referral only with the patient's chart open to them
 * (today's encounter or a reasoned grant, {@link resolveChartAccess}).
 */
async function withReadableNotes(
  tx: TenantTx,
  actor: AuthActor,
  items: readonly InternalReferralItem[],
  now: Date,
): Promise<readonly InternalReferralItem[]> {
  const chartOpen = new Map<string, boolean>();
  const isChartOpen = async (patientId: string): Promise<boolean> => {
    const known = chartOpen.get(patientId);
    if (known !== undefined) {
      return known;
    }
    const open = (await resolveChartAccess(tx, actor, patientId, now)).basis !== "NONE";
    chartOpen.set(patientId, open);
    return open;
  };
  const isPhysician = canAccessResource(actor, "clinical_records", "read");
  const visible: InternalReferralItem[] = [];
  for (const item of items) {
    const isParty =
      actor.professionalId !== null &&
      (actor.professionalId === item.fromProfessionalId ||
        actor.professionalId === item.targetProfessionalId);
    const readsNotes =
      item.notes !== null &&
      (isParty ||
        (isPhysician && item.fromCouncilType === "CRM" && (await isChartOpen(item.patientId))));
    visible.push(readsNotes ? item : { ...item, notes: null });
  }
  return visible;
}

/** One `INTERNAL_REFERRAL_NOTES_VIEWED` per patient whose referral notes the list disclosed. */
async function auditReferralNotesRead(
  tx: TenantTx,
  actor: AuthActor,
  items: readonly InternalReferralItem[],
  clientMeta?: RequestClientMetadata,
): Promise<void> {
  const referralIdsByPatient = new Map<string, string[]>();
  for (const item of items) {
    if (item.notes !== null) {
      referralIdsByPatient.set(item.patientId, [
        ...(referralIdsByPatient.get(item.patientId) ?? []),
        item.id,
      ]);
    }
  }
  for (const [patientId, referralIds] of referralIdsByPatient) {
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
      action: "INTERNAL_REFERRAL_NOTES_VIEWED",
      resourceType: "internal_referral",
      resourceId: referralIds[0] ?? null,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { referralIds },
    });
  }
}
