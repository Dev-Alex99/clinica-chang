import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { selectObservationSeries } from "./observation-series-service";
import { bodyMassIndex, isVitalSignSource, VITAL_SIGN_CODES } from "./vital-sign-codes";
import type { VitalSignCode, VitalSignSource } from "./vital-sign-codes";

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
 * that no correction superseded, in `VITAL_SIGN_CODES` order: the last point of each vital series
 * of {@link selectObservationSeries}. Other observations (lab analytes, history) never reach the
 * vital signs card. Runs on the caller's clinic transaction and does not audit.
 */
export async function selectLatestVitalSigns(
  tx: TenantTx,
  chart: PatientChart,
): Promise<LatestVitalSign[]> {
  const series = await selectObservationSeries(tx, chart, { codes: [...VITAL_SIGN_CODES] });
  const latest: LatestVitalSign[] = [];
  for (const code of VITAL_SIGN_CODES) {
    // A retraction removes a triage value; the code falls back to the measurement before it.
    const point = series
      .find((entry) => entry.code === code)
      ?.points.findLast(
        (candidate) => candidate.value !== null && isVitalSignSource(candidate.source),
      );
    if (point !== undefined && point.value !== null && isVitalSignSource(point.source)) {
      latest.push({
        code,
        value: point.value,
        unit: point.unit,
        measuredAt: point.measuredAt,
        source: point.source,
      });
    }
  }
  return latest;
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
    const measurements = await selectLatestVitalSigns(tx, chart);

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
