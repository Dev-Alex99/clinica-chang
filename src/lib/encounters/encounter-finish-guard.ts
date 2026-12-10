import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { clinicalRecords, specialties } from "@/db/schema";
import type { Encounter } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { hasSignedPsychologyRecordForEncounter } from "@/lib/psychology/psychology-service";

export class EncounterRecordNotSignedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ENCOUNTER_RECORD_NOT_SIGNED" as const;
  public readonly userMessagePtBr = "Assine o prontuário antes de finalizar o atendimento.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} has no signed record`);
    this.name = "EncounterRecordNotSignedError";
  }
}

async function hasSignedClinicalRecord(tx: DbOrTx, encounterId: string): Promise<boolean> {
  const [signed] = await tx
    .select({ id: clinicalRecords.id })
    .from(clinicalRecords)
    .where(and(eq(clinicalRecords.encounterId, encounterId), eq(clinicalRecords.status, "SIGNED")))
    .limit(1);
  return signed !== undefined;
}

/**
 * Closing an encounter (`IN_PROGRESS` → `FINISHED`) requires its prontuário to be `SIGNED`.
 * Psychology records stay behind the psychology service, which answers in the psychologist's
 * RLS scope on its own connection (`db`). That is safe because a signature is final.
 */
export async function assertEncounterRecordSigned(
  tx: DbOrTx,
  encounter: Pick<Encounter, "id" | "specialtyId" | "professionalId">,
  db: AppDatabase,
): Promise<void> {
  const [specialty] = await tx
    .select({ recordDomain: specialties.recordDomain })
    .from(specialties)
    .where(eq(specialties.id, encounter.specialtyId))
    .limit(1);
  if (specialty === undefined) {
    throw new Error(`Specialty of encounter ${encounter.id} not found`);
  }

  const isSigned =
    specialty.recordDomain === "PSYCHOLOGY"
      ? await hasSignedPsychologyRecordForEncounter(
          { encounterId: encounter.id, psychologistId: encounter.professionalId },
          db,
        )
      : await hasSignedClinicalRecord(tx, encounter.id);
  if (!isSigned) {
    throw new EncounterRecordNotSignedError(encounter.id);
  }
}
