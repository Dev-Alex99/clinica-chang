import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { createClinicalRecord, signClinicalRecord } from "@/lib/clinical/clinical-service";

/**
 * Writes and signs a minimal Clínica Geral prontuário for an encounter, as the doctor does
 * before finishing it, inside the encounter's clinic (`scope`). The encounter's specialty must use
 * the Clínica Geral payload.
 */
export async function signMinimalClinicalRecord(
  scope: TenantScope,
  doctor: AuthActor,
  encounterId: string,
): Promise<void> {
  const record = await createClinicalRecord(scope, doctor, {
    encounterId,
    subjective: "Cefaleia há dois dias.",
    specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
  });
  await signClinicalRecord(scope, doctor, record.id);
}
