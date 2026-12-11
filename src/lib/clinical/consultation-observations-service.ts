import { and, eq, inArray } from "drizzle-orm";
import { lockPatient } from "@/db/row-locks";
import { encounterTriages, observationCodes, observations } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { selectCurrentTriageValues } from "@/lib/triage/triage-read";
import type { CurrentTriageValues } from "@/lib/triage/triage-read";
import type { PatientChart } from "./chart-access";
import { consultationObservations } from "./consultation-observations";
import type {
  ObservationProjection,
  ProjectedRecord,
  ProjectedValue,
} from "./consultation-observations";
import {
  observationKey,
  sameObservationValue,
  selectCurrentObservationValues,
} from "./forms/form-history-service";
import { interpretObservation } from "./lab-result-interpretation";
import { isVitalSignCode } from "./vital-sign-codes";

/** The prontuário being signed whose values become observations. */
export interface SignedRecordObservations extends ProjectedRecord {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string;
  /** The history values the draft was prefilled with (review I4); `null` for drafts from before. */
  readonly historyBase: readonly ObservationProjection[] | null;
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
    .where(
      and(eq(encounterTriages.id, triageId), eq(encounterTriages.encounterId, record.encounterId)),
    )
    .limit(1);
  return triage === undefined
    ? undefined
    : (await selectCurrentTriageValues(tx, [triage.id])).get(triage.id);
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
  const triageValues = await broughtInTriageValues(tx, record);
  const projections = consultationObservations(record).filter(
    (projection) =>
      projection.qualifier !== null ||
      !isVitalSignCode(projection.code) ||
      !("value" in projection) ||
      triageValues?.get(projection.code)?.value !== projection.value,
  );
  return writeObservationProjections(
    tx,
    chart,
    record,
    projections,
    recordedByUserId,
    measuredAt,
    record.historyBase,
  );
}

/**
 * Writes the projected values of a prontuário as CONSULTATION observations, with the unit of their
 * code and, for a coded answer, the interpretation its catalogue normal mark gives. A `HISTORY` value (spec 04, OD5) the doctor left as the draft was prefilled (`historyBase`,
 * review I4) or equal to the patient's current one is already recorded and writes nothing: a stale
 * prefill never reverts a value recorded after the draft was opened. Under the patient's lock
 * (level 5) two signatures cannot both write it.
 */
export async function writeObservationProjections(
  tx: TenantTx,
  chart: PatientChart,
  record: Pick<SignedRecordObservations, "id" | "patientId" | "encounterId">,
  projections: readonly ObservationProjection[],
  recordedByUserId: string,
  measuredAt: Date,
  historyBase: readonly ObservationProjection[] | null = null,
): Promise<ConsultationObservationCounts> {
  if (record.patientId !== chart.patientId) {
    throw new Error("Observations are recorded through the chart of the record's patient");
  }
  if (projections.length === 0) {
    return { observations: 0, vitalSigns: 0 };
  }
  const catalog = new Map(
    (
      await tx
        .select({
          code: observationCodes.code,
          category: observationCodes.category,
          ucum: observationCodes.ucum,
          answers: observationCodes.answers,
        })
        .from(observationCodes)
        .where(
          inArray(observationCodes.code, [
            ...new Set(projections.map((projection) => projection.code)),
          ]),
        )
    ).map((row) => [row.code, row] as const),
  );
  const entryOf = (code: string) => {
    const entry = catalog.get(code);
    if (entry === undefined) {
      throw new Error(`Observation code ${code} is not in the catalog`);
    }
    return entry;
  };
  const historyCodes = [
    ...new Set(
      projections.map((p) => p.code).filter((code) => entryOf(code).category === "HISTORY"),
    ),
  ];
  let current: ReadonlyMap<string, ProjectedValue> = new Map();
  if (historyCodes.length > 0) {
    await lockPatient(tx, chart.patientId);
    current = await selectCurrentObservationValues(tx, chart.patientId, historyCodes);
  }
  const base = new Map(
    (historyBase ?? []).map(
      (value) => [observationKey(value.code, value.qualifier), value] as const,
    ),
  );
  const toWrite = projections.filter((projection) => {
    const key = observationKey(projection.code, projection.qualifier);
    const prefilled = entryOf(projection.code).category === "HISTORY" ? base.get(key) : undefined;
    if (prefilled !== undefined && sameObservationValue(prefilled, projection)) {
      return false;
    }
    const previous = current.get(key);
    return previous === undefined || !sameObservationValue(previous, projection);
  });
  if (toWrite.length === 0) {
    return { observations: 0, vitalSigns: 0 };
  }
  await tx.insert(observations).values(
    toWrite.map((projection) => {
      const { category, ucum, answers } = entryOf(projection.code);
      const valueCode = "valueCode" in projection ? projection.valueCode : null;
      return {
        patientId: chart.patientId,
        encounterId: record.encounterId,
        clinicalRecordId: record.id,
        code: projection.code,
        value: "value" in projection ? projection.value : null,
        valueText: "valueText" in projection ? projection.valueText : null,
        valueCode,
        valueDate: "valueDate" in projection ? projection.valueDate : null,
        unit: ucum ?? "",
        qualifier: projection.qualifier,
        // A coded answer reads by its catalogue normal mark (USG findings, review N26); none: null.
        interpretation:
          valueCode === null
            ? null
            : interpretObservation({
                valueType: "CODED",
                value: null,
                valueCode,
                referenceLow: null,
                referenceHigh: null,
                answers,
                decimals: null,
              }),
        measuredAt,
        effectiveDatePrecision: category === "HISTORY" ? ("DAY" as const) : ("INSTANT" as const),
        source: "CONSULTATION" as const,
        recordedByUserId,
      };
    }),
  );
  return {
    observations: toWrite.length,
    vitalSigns: toWrite.filter((projection) => isVitalSignCode(projection.code)).length,
  };
}
