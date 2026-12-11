import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";

/**
 * "Medicação em uso" (spec 03, D4) for one row already loaded: active, and not stopped before
 * today in the clinic timezone. `selectCurrentMedications` applies the same rule in SQL; any other
 * row (suspended by hand, or a treatment whose end date has passed) is a suspended medication.
 */
export function isMedicationInUse(
  medication: { readonly isActive: boolean; readonly stoppedAt: string | null },
  now: Date = new Date(),
): boolean {
  return (
    medication.isActive &&
    (medication.stoppedAt === null || medication.stoppedAt >= formatDateInClinicTimezone(now))
  );
}
