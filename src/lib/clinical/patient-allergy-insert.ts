import type { z } from "zod";
import { patientAllergies } from "@/db/schema";
import type { PatientAllergy } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { TenantTx } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { PatientChart } from "./chart-access";
import type { createAllergySchema } from "./clinical-schemas";

export type ParsedCreateAllergyInput = z.output<typeof createAllergySchema>;

/**
 * Inserts one recorded allergy and its `PATIENT_ALLERGY_CREATED` audit event on the caller's
 * transaction, in the chart the caller opened. RBAC is the caller's responsibility.
 */
export async function insertPatientAllergyWithAudit(
  tx: TenantTx,
  actor: AuthActor,
  chart: PatientChart,
  recordedBy: string,
  input: ParsedCreateAllergyInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientAllergy> {
  const [created] = await tx
    .insert(patientAllergies)
    .values({
      id: generateUuidV7(),
      patientId: chart.patientId,
      category: input.category,
      substance: input.substance,
      reaction: input.reaction ?? null,
      severity: input.severity,
      status: input.status,
      verification: input.verification,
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
    patientId: chart.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      category: created.category,
      severity: created.severity,
      status: created.status,
      verification: created.verification,
    },
  });

  return created;
}
