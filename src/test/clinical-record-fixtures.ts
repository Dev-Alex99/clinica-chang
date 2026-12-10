import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import { encounters } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { createClinicalRecord, signClinicalRecord } from "@/lib/clinical/clinical-service";

/**
 * Writes and signs a minimal Clínica Geral prontuário for an encounter, as the doctor does
 * before finishing it, inside the encounter's own clinic. The encounter's specialty must use
 * the Clínica Geral payload.
 */
export async function signMinimalClinicalRecord(
  doctor: AuthActor,
  encounterId: string,
  db: AppDatabase,
): Promise<void> {
  const [encounter] = await db
    .select({ clinicId: encounters.clinicId })
    .from(encounters)
    .where(eq(encounters.id, encounterId))
    .limit(1);
  if (encounter === undefined) {
    throw new Error("Encounter not found for the clinical record fixture");
  }
  const scope = createTenantScope(parseClinicId(encounter.clinicId), db);
  const record = await createClinicalRecord(scope, doctor, {
    encounterId,
    subjective: "Cefaleia há dois dias.",
    specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
  });
  await signClinicalRecord(scope, doctor, record.id);
}
