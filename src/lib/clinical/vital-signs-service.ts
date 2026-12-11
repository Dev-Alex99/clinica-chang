import { and, asc, desc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { encounterTriages, observations } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { selectCurrentTriageValues } from "@/lib/triage/triage-read";
import type { CurrentTriageValues } from "@/lib/triage/triage-read";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import {
  bodyMassIndex,
  isVitalSignCode,
  isVitalSignSource,
  measurementsFromVitals,
  VITAL_SIGN_CODES,
  VITAL_SIGN_SOURCES,
} from "./vital-sign-codes";
import type { VitalSignCode, VitalSignSource } from "./vital-sign-codes";

/** The signed prontuário whose `vital_signs` snapshot becomes measurements. */
export interface SignedRecordVitals {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string;
  readonly vitalSigns: Readonly<Record<string, unknown>> | null;
}

/**
 * The current values of the reception triage the doctor brought into this prontuário
 * (`vitalSigns.triageId`), when it is the triage of the same encounter.
 */
async function broughtInTriageValues(tx: TenantTx, record: SignedRecordVitals): Promise<CurrentTriageValues | undefined> {
  const triageId = record.vitalSigns?.["triageId"];
  if (typeof triageId !== "string") {
    return undefined;
  }
  const [triage] = await tx
    .select({ id: encounterTriages.id })
    .from(encounterTriages)
    .where(and(eq(encounterTriages.id, triageId), eq(encounterTriages.encounterId, record.encounterId)))
    .limit(1);
  return triage === undefined ? undefined : (await selectCurrentTriageValues(tx, [triage.id])).get(triage.id);
}

/**
 * Writes one CONSULTATION measurement per filled vital sign of a prontuário being signed, inside
 * the signature's transaction (spec 03, D2). A value brought in from the encounter's triage and left
 * unchanged is already measured, so it writes nothing. Returns how many rows it wrote. Writes
 * through the open chart of the record's patient (ticket 20).
 */
export async function recordConsultationVitalSigns(
  tx: TenantTx,
  chart: PatientChart,
  record: SignedRecordVitals,
  recordedByUserId: string,
  measuredAt: Date,
): Promise<number> {
  if (record.patientId !== chart.patientId) {
    throw new Error("Vital signs are recorded through the chart of the record's patient");
  }
  const triageValues = await broughtInTriageValues(tx, record);
  const values = measurementsFromVitals(record.vitalSigns).filter(
    (measurement) => triageValues?.get(measurement.code)?.value !== measurement.value,
  );
  if (values.length === 0) {
    return 0;
  }
  await tx.insert(observations).values(
    values.map((measurement) => ({
      patientId: chart.patientId,
      encounterId: record.encounterId,
      clinicalRecordId: record.id,
      code: measurement.code,
      value: measurement.value,
      unit: measurement.unit,
      measuredAt,
      source: "CONSULTATION" as const,
      recordedByUserId,
    })),
  );
  return values.length;
}

export interface LatestVitalSign {
  readonly code: VitalSignCode;
  readonly value: number;
  readonly unit: string;
  readonly measuredAt: Date;
  readonly source: VitalSignSource;
}

export interface LatestVitalSigns {
  /** The current value of each measured code, in `VITAL_SIGN_CODES` order. */
  readonly measurements: readonly LatestVitalSign[];
  /** From the latest weight and height; computed, never stored. */
  readonly bmi: number | null;
}

/**
 * Per vital sign code, the patient's most recent measurement from the triage or the consultation
 * that no correction superseded, in `VITAL_SIGN_CODES` order. Other observations (lab analytes,
 * history) never reach the vital signs card. Runs on the caller's clinic transaction and does not
 * audit.
 */
export async function selectLatestVitalSigns(tx: TenantTx, patientId: string): Promise<LatestVitalSign[]> {
  const correction = alias(observations, "correction");
  const rows = await tx
    .selectDistinctOn([observations.code], {
      code: observations.code,
      value: observations.value,
      unit: observations.unit,
      measuredAt: observations.measuredAt,
      source: observations.source,
    })
    .from(observations)
    .where(
      and(
        eq(observations.patientId, patientId),
        inArray(observations.code, [...VITAL_SIGN_CODES]),
        inArray(observations.source, [...VITAL_SIGN_SOURCES]),
        // A retraction removes a triage value; the code falls back to the measurement before it.
        isNotNull(observations.value),
        notExists(
          tx
            .select({ id: correction.id })
            .from(correction)
            .where(eq(correction.supersedesId, observations.id)),
        ),
      ),
    )
    .orderBy(
      asc(observations.code),
      desc(observations.measuredAt),
      desc(observations.createdAt),
    );
  const latest: LatestVitalSign[] = [];
  for (const { code, value, unit, measuredAt, source } of rows) {
    if (value !== null && isVitalSignCode(code) && isVitalSignSource(source)) {
      latest.push({ code, value, unit, measuredAt, source });
    }
  }
  return latest.sort((a, b) => VITAL_SIGN_CODES.indexOf(a.code) - VITAL_SIGN_CODES.indexOf(b.code));
}

/**
 * The latest value of each vital sign of a patient: per code, the most recent measurement that no
 * correction superseded. Audited as `OBSERVATIONS_VIEWED`, with the row and code counts.
 */
export async function listLatestVitalSigns(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<LatestVitalSigns> {
  assertAuthorized(actor, "clinical_records", "read");
  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    const measurements = await selectLatestVitalSigns(tx, patientId);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
      action: "OBSERVATIONS_VIEWED",
      resourceType: "observation",
      resourceId: null,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        resultCount: measurements.length,
        codeCount: new Set(measurements.map((measurement) => measurement.code)).size,
        ...chartAccessAuditMetadata(chart),
      },
    });

    const valueOf = (code: VitalSignCode): number | null =>
      measurements.find((measurement) => measurement.code === code)?.value ?? null;
    return { measurements, bmi: bodyMassIndex(valueOf("WEIGHT"), valueOf("HEIGHT")) };
  });
}
