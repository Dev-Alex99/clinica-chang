import { and, eq } from "drizzle-orm";
import { patientMedications } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { lockPatient } from "@/db/row-locks";
import { generateUuidV7 } from "@/db/uuid";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { classifyPrescribedMedication } from "@/lib/catalogs/medication-classification";
import { normalizeSearchText } from "@/lib/catalogs/normalize-search-text";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { selectCurrentMedications } from "@/lib/clinical/current-medications";
import type { CurrentMedication } from "@/lib/clinical/current-medications";
import type { PersistedDocumentPayload } from "./document-schemas";
import { routeText } from "./prescription-posology";

type IssuedPrescriptionItem = NonNullable<PersistedDocumentPayload["items"]>[number];

/** The issued prescription whose items join the patient's medications in use. */
export interface PrescriptionMedicationSyncContext {
  readonly documentId: string;
  /** The open chart of the prescription's patient (ticket 20): the medications in use are its. */
  readonly chart: PatientChart;
  readonly professionalId: string;
  readonly issuedAt: Date;
  readonly actor: {
    readonly actorId: string;
    readonly actorRole: string;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
  };
}

interface MedicationIdentity {
  readonly normalizedName: string;
  readonly catalogId: string | null;
}

function identityOf(medication: string, catalogId?: string): MedicationIdentity {
  return {
    normalizedName: normalizeSearchText(medication),
    catalogId: classifyPrescribedMedication(medication, catalogId).catalogItem?.id ?? null,
  };
}

function isSameMedication(a: MedicationIdentity, b: MedicationIdentity): boolean {
  return (
    a.normalizedName === b.normalizedName || (a.catalogId !== null && a.catalogId === b.catalogId)
  );
}

/** `YYYY-MM-DD` plus `days` calendar days. */
function addDaysToIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function optionalText(value: string | undefined): string | null {
  return value === undefined || value.trim().length === 0 ? null : value;
}

/** When the prescribed item stops: `null` (open-ended) unless its duration is a number of days. */
function prescribedStopOf(item: IssuedPrescriptionItem, issuedOn: string): string | null {
  return item.duration?.kind === "DAYS" ? addDaysToIsoDate(issuedOn, item.duration.days) : null;
}

/**
 * Review I2: renewing a medication in use carries it at least as far as the renewal does, so it never
 * drops out of "em uso" (and out of the interaction check) while the patient still takes it. The
 * later stop date wins, an open-ended one (`null`) over any date; a continuous renewal makes it
 * continuous. The renewal's posology, when given, is the current one.
 */
function renewalOf(
  current: Pick<CurrentMedication, "stoppedAt" | "isContinuous">,
  item: IssuedPrescriptionItem,
  issuedOn: string,
) {
  const prescribedStop = prescribedStopOf(item, issuedOn);
  const stoppedAt =
    current.stoppedAt === null || prescribedStop === null
      ? null
      : current.stoppedAt > prescribedStop
        ? current.stoppedAt
        : prescribedStop;
  return {
    stoppedAt,
    isContinuous: current.isContinuous || item.duration?.kind === "CONTINUOUS",
    ...(optionalText(item.dosage) === null ? {} : { dosage: optionalText(item.dosage) }),
    ...(optionalText(item.frequency) === null ? {} : { frequency: optionalText(item.frequency) }),
    ...(item.route === undefined ? {} : { route: routeText(item.route) }),
  };
}

/**
 * Spec 03, D9 (opt-out): every issued item with `addToActiveMedications` (absent means yes) joins
 * the patient's medications in use, inside the issuance transaction. An item already in use (same
 * catalog entry or same normalized name, under the one "medicação em uso" definition) is not
 * duplicated: only its last prescription changes. A new row starts on the issue date in the
 * clinic's timezone and, for a duration in days, stops that many days later.
 * Audited as `PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION` with counts only, never names.
 */
export async function syncPrescribedMedications(
  tx: TenantTx,
  context: PrescriptionMedicationSyncContext,
  items: readonly IssuedPrescriptionItem[],
): Promise<void> {
  // Review N11 (pending clinical validation): an item taken only if needed has no end, so it would
  // stay "em uso" forever and turn a dated treatment of the same drug open-ended; it is not synced.
  const optedIn = items.filter(
    (item) => item.addToActiveMedications !== false && item.duration?.kind !== "AS_NEEDED",
  );
  if (optedIn.length === 0) {
    return;
  }

  const issuedOn = formatDateInClinicTimezone(context.issuedAt);
  // Review I6: read-then-write under the patient's lock, so a racing issuance or revocation waits.
  await lockPatient(tx, context.chart.patientId);
  const inUse = await selectCurrentMedications(tx, context.chart.patientId, context.issuedAt);
  const known = inUse.map((row) => ({ ...row, identity: identityOf(row.medicationName) }));
  const touchedIds = new Set<string>();
  let createdCount = 0;
  let refreshedCount = 0;

  for (const item of optedIn) {
    const identity = identityOf(item.medication, item.catalogId);
    const match = known.find((row) => isSameMedication(row.identity, identity));
    if (match !== undefined) {
      if (!touchedIds.has(match.id)) {
        touchedIds.add(match.id);
        refreshedCount += 1;
        await tx
          .update(patientMedications)
          .set({
            ...renewalOf(match, item, issuedOn),
            lastPrescribedDocumentId: context.documentId,
            lastPrescribedAt: context.issuedAt,
            updatedAt: context.issuedAt,
          })
          .where(eq(patientMedications.id, match.id));
      }
      continue;
    }

    const id = generateUuidV7();
    const duration = item.duration;
    await tx.insert(patientMedications).values({
      id,
      patientId: context.chart.patientId,
      medicationName: item.medication,
      dosage: optionalText(item.dosage),
      frequency: optionalText(item.frequency),
      route: item.route === undefined ? null : routeText(item.route),
      isContinuous: duration?.kind === "CONTINUOUS",
      isActive: true,
      startedAt: issuedOn,
      stoppedAt: prescribedStopOf(item, issuedOn),
      recordedByProfessionalId: context.professionalId,
      sourceDocumentId: context.documentId,
      lastPrescribedDocumentId: context.documentId,
      lastPrescribedAt: context.issuedAt,
      // Equal timestamps mark the row as untouched since the prescription created it.
      createdAt: context.issuedAt,
      updatedAt: context.issuedAt,
    });
    known.push({
      id,
      medicationName: item.medication,
      dosage: null,
      frequency: null,
      stoppedAt: prescribedStopOf(item, issuedOn),
      isContinuous: duration?.kind === "CONTINUOUS",
      identity,
    });
    touchedIds.add(id);
    createdCount += 1;
  }

  await recordAuditEvent(tx, {
    ...context.actor,
    action: "PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION",
    resourceType: "patient_medication",
    resourceId: null,
    patientId: context.chart.patientId,
    metadata: { documentId: context.documentId, createdCount, refreshedCount },
  });
}

/**
 * On revoking a prescription: deactivates, as of the revocation date, the medications in use that
 * this prescription created and that nobody changed afterwards (no edit and no later prescription).
 * Returns how many were deactivated. Writes through the open chart of the prescription's patient.
 */
export async function deactivateMedicationsCreatedByPrescription(
  tx: TenantTx,
  chart: PatientChart,
  documentId: string,
  revokedAt: Date,
): Promise<number> {
  // Review I6: a racing issuance must not renew a row this revocation is about to deactivate.
  await lockPatient(tx, chart.patientId);
  const deactivated = await tx
    .update(patientMedications)
    .set({
      isActive: false,
      stoppedAt: formatDateInClinicTimezone(revokedAt),
      updatedAt: revokedAt,
    })
    .where(
      and(
        eq(patientMedications.patientId, chart.patientId),
        eq(patientMedications.sourceDocumentId, documentId),
        eq(patientMedications.lastPrescribedDocumentId, documentId),
        eq(patientMedications.isActive, true),
        eq(patientMedications.updatedAt, patientMedications.createdAt),
      ),
    )
    .returning({ id: patientMedications.id });
  return deactivated.length;
}
