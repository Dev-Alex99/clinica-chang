import { and, eq, sql } from "drizzle-orm";
import { lockEncounter } from "@/db/row-locks";
import { encounters } from "@/db/schema";
import type { EncounterStatus } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { syncAppointmentWithClosedEncounter } from "@/lib/appointments/appointment-encounter-sync";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { lockEncounterTriage } from "@/lib/triage/triage-read";
import { EncounterNotFoundError, OptimisticLockError } from "./encounter-errors";
import { assertEncounterRecordSigned } from "./encounter-finish-guard";
import { queryQueueItems } from "./encounter-queue-items";
import type { EncounterQueueItem } from "./encounter-queue-items";
import { assertValidEncounterTransition } from "./encounter-state-machine";
import { emitQueueNotification } from "./sse-hub";

export async function loadHydratedEncounter(
  dbOrTx: TenantTx,
  encounterId: string,
): Promise<EncounterQueueItem> {
  const [item] = await queryQueueItems(dbOrTx, eq(encounters.id, encounterId));
  if (item === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }
  return item;
}

export interface EncounterTransition {
  readonly targetStatus: EncounterStatus;
  readonly version: number;
  readonly reason?: string | undefined;
}

/**
 * Moves an encounter to `targetStatus` inside the caller's transaction: RBAC, state machine,
 * optimistic lock (`version`), timestamps, the signature requirement and appointment sync on
 * `FINISHED`, the `ENCOUNTER_STATUS_CHANGE` audit (with `via` when given) and `pg_notify`.
 */
export async function transitionEncounterInTx(
  tx: TenantTx,
  actor: AuthActor,
  encounterId: string,
  input: EncounterTransition,
  clientMeta: RequestClientMetadata,
  via?: string,
): Promise<EncounterQueueItem> {
  const now = new Date();
  // Lock order level 2 (src/db/row-locks.ts): the encounter before its triage or record.
  const locked = await lockEncounter(tx, encounterId);
  if (locked === null) {
    throw new EncounterNotFoundError(encounterId);
  }
  const existing = locked.row;

  assertAuthorized(actor, "encounters", "update", {
    recordOwnerProfessionalId: existing.professionalId,
  });

  if (existing.version !== input.version) {
    throw new OptimisticLockError(existing.id, input.version);
  }

  assertValidEncounterTransition(existing.status, input.targetStatus);

  const timestampPatch: {
    calledAt?: Date;
    startedAt?: Date;
    finishedAt?: Date;
  } = {};

  if (input.targetStatus === "CALLED") {
    timestampPatch.calledAt = now;
  } else if (input.targetStatus === "IN_PROGRESS") {
    timestampPatch.startedAt = now;
    await lockEncounterTriage(tx, locked, now); // The triage freezes as the consultation starts (spec 03, D3).
  } else if (input.targetStatus === "FINISHED") {
    await assertEncounterRecordSigned(tx, existing);
    timestampPatch.finishedAt = now;
  }

  const [updated] = await tx
    .update(encounters)
    .set({
      status: input.targetStatus,
      ...timestampPatch,
      version: sql`${encounters.version} + 1`,
      updatedAt: now,
    })
    .where(and(eq(encounters.id, existing.id), eq(encounters.version, input.version)))
    .returning();

  if (updated === undefined) {
    throw new OptimisticLockError(existing.id, input.version);
  }

  const actorRole = actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
  await syncAppointmentWithClosedEncounter(tx, updated, {
    actorId: actor.userId,
    actorRole,
    clientMeta,
    now,
  });

  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole,
    action: "ENCOUNTER_STATUS_CHANGE",
    resourceType: "encounter",
    resourceId: updated.id,
    patientId: updated.patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      fromStatus: existing.status,
      toStatus: updated.status,
      previousVersion: existing.version,
      version: updated.version,
      hasReason: input.reason !== undefined,
      ...(via !== undefined ? { via } : {}),
    },
  });

  await emitQueueNotification(tx, {
    type: "ENCOUNTER_UPDATED",
    encounterId: updated.id,
    professionalId: updated.professionalId,
    roomId: updated.roomId,
    status: updated.status,
    version: updated.version,
    timestamp: now.toISOString(),
  });

  return loadHydratedEncounter(tx, updated.id);
}
