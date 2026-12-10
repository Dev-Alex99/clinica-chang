import type { z } from "zod";
import { patientAllergies } from "@/db/schema";
import type { PatientAllergy } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { createAllergySchema } from "./clinical-schemas";

export type ParsedCreateAllergyInput = z.output<typeof createAllergySchema>;

/**
 * Inserts one recorded allergy and its `PATIENT_ALLERGY_CREATED` audit event on the caller's
 * transaction. Authorization and patient existence are the caller's responsibility.
 */
export async function insertPatientAllergyWithAudit(
  tx: DbOrTx,
  actor: AuthActor,
  patientId: string,
  recordedBy: string,
  input: ParsedCreateAllergyInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientAllergy> {
  const [created] = await tx
    .insert(patientAllergies)
    .values({
      id: generateUuidV7(),
      patientId,
      category: input.category,
      substance: input.substance,
      reaction: input.reaction ?? null,
      severity: input.severity,
      status: input.status,
      recordedBy,
    })
    .returning();

  if (created === undefined) {
    throw new Error("Patient allergy insert returned no row");
  }

  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
    action: "PATIENT_ALLERGY_CREATED",
    resourceType: "patient_allergy",
    resourceId: created.id,
    patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      category: created.category,
      severity: created.severity,
      status: created.status,
    },
  });

  return created;
}
