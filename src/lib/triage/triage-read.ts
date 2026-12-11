import { and, eq, inArray, isNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { encounterTriages, observations, users } from "@/db/schema";
import type { LockedEncounter } from "@/db/row-locks";
import type { TenantTx } from "@/db/tenant-scope";
import { vitalFlagsOf } from "@/lib/clinical/vital-flags";
import type { VitalFlag } from "@/lib/clinical/vital-flags";
import { isVitalSignCode } from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode } from "@/lib/clinical/vital-sign-codes";

/** First line of the chief complaint as a queue row shows it. */
export const TRIAGE_PREVIEW_MAX_LENGTH = 80;

/** The current (not superseded) triage measurement of a code. */
export interface CurrentTriageMeasurement {
  readonly id: string;
  readonly value: number;
}

export type CurrentTriageValues = ReadonlyMap<VitalSignCode, CurrentTriageMeasurement>;

/** What a queue row says about the triage (spec 03, D4); `null` for a Psychology encounter. */
export interface QueueTriage {
  readonly recorded: boolean;
  readonly chiefComplaintPreview: string | null;
  readonly flags: readonly VitalFlag[];
}

/** The triage of the visit in the patient summary header. */
export interface VisitTriage {
  readonly chiefComplaint: string;
  readonly recordedAt: string;
  readonly recordedByName: string;
  readonly flags: readonly VitalFlag[];
}

/** Per triage, the current value of each measured code: the rows no correction superseded. */
export async function selectCurrentTriageValues(
  tx: TenantTx,
  triageIds: readonly string[],
): Promise<Map<string, Map<VitalSignCode, CurrentTriageMeasurement>>> {
  const byTriage = new Map<string, Map<VitalSignCode, CurrentTriageMeasurement>>();
  if (triageIds.length === 0) {
    return byTriage;
  }
  const correction = alias(observations, "correction");
  const rows = await tx
    .select({
      id: observations.id,
      triageId: observations.triageId,
      code: observations.code,
      value: observations.value,
    })
    .from(observations)
    .where(
      and(
        inArray(observations.triageId, [...triageIds]),
        notExists(
          tx
            .select({ id: correction.id })
            .from(correction)
            .where(eq(correction.supersedesId, observations.id)),
        ),
      ),
    );
  for (const row of rows) {
    // A retraction (no value) leaves its code without a current value.
    if (row.triageId === null || row.value === null || !isVitalSignCode(row.code)) {
      continue;
    }
    const values = byTriage.get(row.triageId) ?? new Map<VitalSignCode, CurrentTriageMeasurement>();
    values.set(row.code, { id: row.id, value: row.value });
    byTriage.set(row.triageId, values);
  }
  return byTriage;
}

export function flagsOfTriageValues(values: CurrentTriageValues | undefined): VitalFlag[] {
  const plain: Partial<Record<VitalSignCode, number>> = {};
  for (const [code, measurement] of values ?? []) {
    plain[code] = measurement.value;
  }
  return vitalFlagsOf(plain);
}

function previewOf(chiefComplaint: string): string {
  const firstLine = chiefComplaint.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  return firstLine.length <= TRIAGE_PREVIEW_MAX_LENGTH
    ? firstLine
    : `${firstLine.slice(0, TRIAGE_PREVIEW_MAX_LENGTH - 1)}…`;
}

/** The queue view of the triage of each encounter; encounters without one get `recorded: false`. */
export async function selectQueueTriages(
  tx: TenantTx,
  encounterIds: readonly string[],
): Promise<Map<string, QueueTriage>> {
  const result = new Map<string, QueueTriage>();
  if (encounterIds.length === 0) {
    return result;
  }
  const triages = await tx
    .select({
      id: encounterTriages.id,
      encounterId: encounterTriages.encounterId,
      chiefComplaint: encounterTriages.chiefComplaint,
    })
    .from(encounterTriages)
    .where(inArray(encounterTriages.encounterId, [...encounterIds]));
  const values = await selectCurrentTriageValues(
    tx,
    triages.map((triage) => triage.id),
  );
  for (const triage of triages) {
    result.set(triage.encounterId, {
      recorded: true,
      chiefComplaintPreview: previewOf(triage.chiefComplaint),
      flags: flagsOfTriageValues(values.get(triage.id)),
    });
  }
  return result;
}

/** The triage of an encounter as the summary header shows it, or `null` when none was recorded. */
export async function loadVisitTriage(
  tx: TenantTx,
  encounterId: string,
): Promise<VisitTriage | null> {
  const [triage] = await tx
    .select({
      id: encounterTriages.id,
      chiefComplaint: encounterTriages.chiefComplaint,
      recordedAt: encounterTriages.recordedAt,
      recordedByName: users.fullName,
    })
    .from(encounterTriages)
    .innerJoin(users, eq(encounterTriages.recordedByUserId, users.id))
    .where(eq(encounterTriages.encounterId, encounterId))
    .limit(1);
  if (triage === undefined) {
    return null;
  }
  const values = await selectCurrentTriageValues(tx, [triage.id]);
  return {
    chiefComplaint: triage.chiefComplaint,
    recordedAt: triage.recordedAt.toISOString(),
    recordedByName: triage.recordedByName,
    flags: flagsOfTriageValues(values.get(triage.id)),
  };
}

/**
 * Freezes the encounter's triage (spec 03, D3) when its consultation starts or its record is signed;
 * a no-op without one. Takes the {@link LockedEncounter}: under the encounter's lock, a first triage
 * saved concurrently has either committed (and is frozen here) or not started.
 */
export async function lockEncounterTriage(
  tx: TenantTx,
  encounter: LockedEncounter,
  now: Date,
): Promise<void> {
  await tx
    .update(encounterTriages)
    .set({ lockedAt: now })
    .where(
      and(eq(encounterTriages.encounterId, encounter.row.id), isNull(encounterTriages.lockedAt)),
    );
}
