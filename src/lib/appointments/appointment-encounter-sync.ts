import { eq, sql } from "drizzle-orm";
import { appointments } from "@/db/schema";
import type { AppointmentStatus, EncounterStatus } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { assertValidAppointmentTransition } from "./appointment-transitions";

/** Appointment status that mirrors each closing encounter status. */
const APPOINTMENT_STATUS_FOR_CLOSED_ENCOUNTER: Readonly<
  Partial<Record<EncounterStatus, AppointmentStatus>>
> = {
  FINISHED: "COMPLETED",
  CANCELLED: "CANCELLED",
  NO_SHOW: "NO_SHOW",
};

export interface SyncedEncounter {
  readonly id: string;
  readonly appointmentId: string | null;
  readonly status: EncounterStatus;
}

export interface EncounterSyncContext {
  readonly actorId: string;
  readonly actorRole: string | null;
  readonly clientMeta: RequestClientMetadata;
  readonly now: Date;
}

/**
 * Closes the checked-in appointment of an encounter that just ended, inside the caller's
 * transaction: `FINISHED` → `COMPLETED`, `CANCELLED` → `CANCELLED`, `NO_SHOW` → `NO_SHOW`.
 * Records `APPOINTMENT_STATUS_CHANGE` with `metadata.source = "ENCOUNTER_SYNC"`.
 * Walk-ins without appointment, non-closing encounter statuses and appointments already in
 * the target status are left as is.
 */
export async function syncAppointmentWithClosedEncounter(
  tx: DbOrTx,
  encounter: SyncedEncounter,
  context: EncounterSyncContext,
): Promise<void> {
  const appointmentId = encounter.appointmentId;
  const targetStatus = APPOINTMENT_STATUS_FOR_CLOSED_ENCOUNTER[encounter.status];
  if (appointmentId === null || targetStatus === undefined) {
    return;
  }

  const [existing] = await tx
    .select({
      status: appointments.status,
      patientId: appointments.patientId,
    })
    .from(appointments)
    .where(eq(appointments.id, appointmentId))
    .for("update");

  if (existing === undefined || existing.status === targetStatus) {
    return;
  }

  assertValidAppointmentTransition(existing.status, targetStatus, "ENCOUNTER_SYNC");

  const [updated] = await tx
    .update(appointments)
    .set({
      status: targetStatus,
      version: sql`${appointments.version} + 1`,
      updatedAt: context.now,
    })
    .where(eq(appointments.id, appointmentId))
    .returning({ version: appointments.version });

  await recordAuditEvent(tx, {
    actorId: context.actorId,
    actorRole: context.actorRole,
    action: "APPOINTMENT_STATUS_CHANGE",
    resourceType: "appointment",
    resourceId: appointmentId,
    patientId: existing.patientId,
    ipAddress: context.clientMeta.ipAddress,
    userAgent: context.clientMeta.userAgent,
    metadata: {
      source: "ENCOUNTER_SYNC",
      encounterId: encounter.id,
      previousStatus: existing.status,
      nextStatus: targetStatus,
      version: updated?.version ?? null,
    },
  });
}
