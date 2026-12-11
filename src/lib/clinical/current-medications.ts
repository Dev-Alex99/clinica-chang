import { and, desc, eq, gte, isNull, or } from "drizzle-orm";
import { patientMedications } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";

export interface CurrentMedication {
  readonly id: string;
  readonly medicationName: string;
  readonly dosage: string | null;
  readonly frequency: string | null;
  readonly stoppedAt: string | null;
  readonly isContinuous: boolean;
}

/**
 * "Medicação em uso" (spec 03, D4): active, and not stopped before today in the clinic timezone
 * (`stopped_at` null, today or later). The patient summary and the server-side prescription safety
 * check both read the patient's medications through this one definition.
 */
export async function selectCurrentMedications(
  tx: TenantTx,
  patientId: string,
  now: Date = new Date(),
): Promise<readonly CurrentMedication[]> {
  const today = formatDateInClinicTimezone(now);
  return tx
    .select({
      id: patientMedications.id,
      medicationName: patientMedications.medicationName,
      dosage: patientMedications.dosage,
      frequency: patientMedications.frequency,
      stoppedAt: patientMedications.stoppedAt,
      isContinuous: patientMedications.isContinuous,
    })
    .from(patientMedications)
    .where(
      and(
        eq(patientMedications.patientId, patientId),
        eq(patientMedications.isActive, true),
        or(isNull(patientMedications.stoppedAt), gte(patientMedications.stoppedAt, today)),
      ),
    )
    .orderBy(desc(patientMedications.createdAt));
}
