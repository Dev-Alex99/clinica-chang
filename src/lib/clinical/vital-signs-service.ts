import { and, asc, desc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { observations } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import {
  bodyMassIndex,
  isVitalSignCode,
  isVitalSignSource,
  VITAL_SIGN_CODES,
  VITAL_SIGN_SOURCES,
} from "./vital-sign-codes";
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
