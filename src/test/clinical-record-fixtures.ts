import type { AppDatabase } from "@/db";
import type { AuthActor } from "@/lib/auth/roles";
import { createClinicalRecord, signClinicalRecord } from "@/lib/clinical/clinical-service";

/**
 * Writes and signs a minimal Clínica Geral prontuário for an encounter, as the doctor does
 * before finishing it. The encounter's specialty must use the Clínica Geral payload.
 */
export async function signMinimalClinicalRecord(
  doctor: AuthActor,
  encounterId: string,
  db: AppDatabase,
): Promise<void> {
  const record = await createClinicalRecord(
    doctor,
    {
      encounterId,
      subjective: "Cefaleia há dois dias.",
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
    },
    undefined,
    db,
  );
  await signClinicalRecord(doctor, record.id, undefined, db);
}
