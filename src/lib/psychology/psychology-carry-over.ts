import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { encounters, psychologyRecords } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { enforcePsychologyAccess, resolveActorRole } from "./psychology-access";
import { runAsPsychologist } from "./psychologist-scope";
import { decryptRecordContent, PsychologyEncounterNotFoundError } from "./psychology-service";

export const psychologyCarryOverEncounterIdSchema = z.string().uuid("ID do atendimento inválido.");

/** The focus the psychologist planned at the end of her last signed session with the patient. */
export interface PsychologyCarryOver {
  readonly sourceRecordId: string;
  readonly sessionNumber: number | null;
  readonly signedAt: Date;
  readonly nextSessionFocus: string | null;
}

const ATTEMPTED_ACTION = "PSYCHOLOGY_RECORD_VIEWED";

/**
 * Previous session focus for a new psychology session (spec 03, D13). Only the CRP psychologist
 * the encounter is assigned to may ask; every other role is refused (403) with an audited
 * `ACCESS_DENIED`. The record is read and decrypted inside her own RLS scope
 * (`withPsychologistScope`), so only records she owns in the active clinic can be found; a
 * draft never counts. Reading one is audited as `PSYCHOLOGY_RECORD_VIEWED` (`viewType: "carry-over"`).
 */
export async function getPsychologyCarryOver(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  clientMeta?: RequestClientMetadata,
): Promise<PsychologyCarryOver | null> {
  const encounterId = psychologyCarryOverEncounterIdSchema.parse(rawEncounterId);
  const meta = clientMeta !== undefined ? { clientMeta } : {};

  const psychologistId = await enforcePsychologyAccess({
    scope,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: ATTEMPTED_ACTION,
    ...meta,
  });

  const [encounter] = await scope.run((tx) =>
    tx
      .select({ patientId: encounters.patientId, professionalId: encounters.professionalId })
      .from(encounters)
      .where(eq(encounters.id, encounterId))
      .limit(1),
  );
  if (encounter === undefined) {
    throw new PsychologyEncounterNotFoundError(encounterId);
  }

  await enforcePsychologyAccess({
    scope,
    actor,
    recordOwnerProfessionalId: encounter.professionalId,
    attemptedAction: ATTEMPTED_ACTION,
    patientId: encounter.patientId,
    ...meta,
  });

  return runAsPsychologist(scope, psychologistId, async (tx) => {
    const [row] = await tx
      .select()
      .from(psychologyRecords)
      .where(
        and(
          eq(psychologyRecords.patientId, encounter.patientId),
          eq(psychologyRecords.psychologistId, psychologistId),
          eq(psychologyRecords.status, "SIGNED"),
          ne(psychologyRecords.encounterId, encounterId),
        ),
      )
      .orderBy(desc(psychologyRecords.signedAt), desc(psychologyRecords.createdAt))
      .limit(1);
    if (row === undefined || row.signedAt === null) {
      return null;
    }

    const content = decryptRecordContent(row);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_RECORD_VIEWED",
      resourceType: "psychology_record",
      resourceId: row.id,
      patientId: row.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { viewType: "carry-over", encounterId },
    });

    return {
      sourceRecordId: row.id,
      sessionNumber: row.sessionNumber,
      signedAt: row.signedAt,
      nextSessionFocus: content.nextSessionFocus ?? null,
    };
  });
}
