import { and, eq } from "drizzle-orm";
import { encounterTriages, observations } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { selectCurrentTriageValues } from "@/lib/triage/triage-read";
import type { CurrentTriageValues } from "@/lib/triage/triage-read";
import type { PatientChart } from "./chart-access";
import { consultationObservations } from "./consultation-observations";
import type { ObservationProjection, ProjectedRecord } from "./consultation-observations";
import { OBSERVATION_CODE_SEEDS } from "./observation-codes";
import { isVitalSignCode } from "./vital-sign-codes";

/** The prontuário being signed whose values become observations. */
export interface SignedRecordObservations extends ProjectedRecord {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string;
}

export interface ConsultationObservationCounts {
  /** Rows written. */
  readonly observations: number;
  /** Of them, vital sign rows. */
  readonly vitalSigns: number;
}

/**
 * The current values of the reception triage the doctor brought into this prontuário
 * (`vitalSigns.triageId`), when it is the triage of the same encounter.
 */
async function broughtInTriageValues(
  tx: TenantTx,
  record: SignedRecordObservations,
): Promise<CurrentTriageValues | undefined> {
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

const QUANTITY_UNITS: ReadonlyMap<string, string> = new Map(
  OBSERVATION_CODE_SEEDS.flatMap((seed) =>
    seed.valueType === "QUANTITY" && seed.ucum !== null ? [[seed.code, seed.ucum] as const] : [],
  ),
);

function unitOf(projection: ObservationProjection): string {
  const unit = QUANTITY_UNITS.get(projection.code);
  if (unit === undefined) {
    throw new Error(`Observation code ${projection.code} is not a QUANTITY code of the catalog`);
  }
  return unit;
}

/**
 * Writes one CONSULTATION observation per value the signed prontuário projects (its vital signs and
 * its payload version's measurable fields), inside the signature's transaction (spec 04, D5;
 * spec 03, D2). An unqualified value brought in from the encounter's triage and left unchanged is
 * already measured, so it writes nothing. Writes through the open chart of the record's patient.
 */
export async function recordConsultationObservations(
  tx: TenantTx,
  chart: PatientChart,
  record: SignedRecordObservations,
  recordedByUserId: string,
  measuredAt: Date,
): Promise<ConsultationObservationCounts> {
  if (record.patientId !== chart.patientId) {
    throw new Error("Observations are recorded through the chart of the record's patient");
  }
  const triageValues = await broughtInTriageValues(tx, record);
  const projections = consultationObservations(record).filter(
    (projection) =>
      projection.qualifier !== null ||
      !isVitalSignCode(projection.code) ||
      triageValues?.get(projection.code)?.value !== projection.value,
  );
  if (projections.length === 0) {
    return { observations: 0, vitalSigns: 0 };
  }
  await tx.insert(observations).values(
    projections.map((projection) => ({
      patientId: chart.patientId,
      encounterId: record.encounterId,
      clinicalRecordId: record.id,
      code: projection.code,
      value: projection.value,
      unit: unitOf(projection),
      qualifier: projection.qualifier,
      measuredAt,
      source: "CONSULTATION" as const,
      recordedByUserId,
    })),
  );
  return {
    observations: projections.length,
    vitalSigns: projections.filter((projection) => isVitalSignCode(projection.code)).length,
  };
}
