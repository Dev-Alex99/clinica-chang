import { and, asc, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { observationCodes, observations } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { PatientChart } from "../chart-access";
import type { ObservationProjection, ProjectedValue } from "../consultation-observations";
import type { FormDefinition, FormPatientContext, FormValue, FormValues } from "./form-definition";
import { observedFields } from "./form-observations";

/**
 * History fields (spec 04, D5, OD5): a form field whose observation code is of the `HISTORY`
 * category (birth data, obstetric history) shows the patient's current value, and signing writes a
 * row only when the doctor changed it from the value the draft was prefilled with. "Current" is the latest row of the code (and qualifier) that
 * no correction superseded and that is not a retraction.
 */

/** The current value of each `(code, qualifier)` of the patient among `codes`. */
export async function selectCurrentObservationValues(
  tx: TenantTx,
  patientId: string,
  codes: readonly string[],
): Promise<Map<string, ProjectedValue>> {
  const current = new Map<string, ProjectedValue>();
  if (codes.length === 0) {
    return current;
  }
  const correction = alias(observations, "correction");
  const rows = await tx
    .selectDistinctOn([observations.code, observations.qualifier], {
      code: observations.code,
      qualifier: observations.qualifier,
      value: observations.value,
      valueText: observations.valueText,
      valueCode: observations.valueCode,
      valueDate: observations.valueDate,
    })
    .from(observations)
    .where(
      and(
        eq(observations.patientId, patientId),
        inArray(observations.code, [...codes]),
        sql`num_nonnulls(${observations.value}, ${observations.valueText}, ${observations.valueCode}, ${observations.valueDate}) = 1`,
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
      asc(observations.qualifier),
      desc(observations.measuredAt),
      desc(observations.createdAt),
    );
  for (const row of rows) {
    const value: ProjectedValue | null =
      row.value !== null
        ? { value: row.value }
        : row.valueText !== null
          ? { valueText: row.valueText }
          : row.valueCode !== null
            ? { valueCode: row.valueCode }
            : row.valueDate !== null
              ? { valueDate: row.valueDate }
              : null;
    if (value !== null) {
      current.set(observationKey(row.code, row.qualifier), value);
    }
  }
  return current;
}

export function observationKey(code: string, qualifier: string | null): string {
  return `${code}\u0000${qualifier ?? ""}`;
}

/** Whether two values are the same, column by column. */
export function sameObservationValue(a: ProjectedValue, b: ProjectedValue): boolean {
  return (
    ("value" in a ? a.value : null) === ("value" in b ? b.value : null) &&
    ("valueText" in a ? a.valueText : null) === ("valueText" in b ? b.valueText : null) &&
    ("valueCode" in a ? a.valueCode : null) === ("valueCode" in b ? b.valueCode : null) &&
    ("valueDate" in a ? a.valueDate : null) === ("valueDate" in b ? b.valueDate : null)
  );
}

/** The codes among `codes` that the catalog files under `HISTORY`. */
export async function selectHistoryCodes(
  tx: TenantTx,
  codes: readonly string[],
): Promise<ReadonlySet<string>> {
  if (codes.length === 0) {
    return new Set();
  }
  const rows = await tx
    .select({ code: observationCodes.code })
    .from(observationCodes)
    .where(
      and(inArray(observationCodes.code, [...codes]), eq(observationCodes.category, "HISTORY")),
    );
  return new Set(rows.map((row) => row.code));
}

function formValueOf(value: ProjectedValue): FormValue {
  if ("value" in value) return value.value;
  if ("valueText" in value) return value.valueText;
  if ("valueCode" in value) return value.valueCode;
  return value.valueDate;
}

/** What a new prontuário is prefilled with, and the history values it was prefilled from. */
export interface FormHistoryPrefill {
  readonly values: FormValues;
  /**
   * The patient's current value of each prefilled history code (review I4): signing writes a history
   * value only when the doctor changed it from this base, so a stale prefill never reverts a newer one.
   */
  readonly base: readonly ObservationProjection[];
}

/**
 * The values a new prontuário of `definition` starts with: each history field the patient has a
 * current value for, among the fields that apply to them. Reads through the open chart of the patient.
 */
export async function formHistoryPrefill(
  tx: TenantTx,
  chart: PatientChart,
  definition: FormDefinition,
  patient?: FormPatientContext,
): Promise<FormHistoryPrefill> {
  const fields = observedFields(definition, patient);
  const historyCodes = await selectHistoryCodes(
    tx,
    fields.map(({ observationCode }) => observationCode),
  );
  const history = fields.filter(({ observationCode }) => historyCodes.has(observationCode));
  const current = await selectCurrentObservationValues(
    tx,
    chart.patientId,
    history.map(({ observationCode }) => observationCode),
  );
  const values: Record<string, FormValue> = {};
  const base: ObservationProjection[] = [];
  for (const { field, observationCode } of history) {
    const value = current.get(observationKey(observationCode, null));
    if (value !== undefined) {
      values[field.id] = formValueOf(value);
      base.push({ code: observationCode, qualifier: null, ...value });
    }
  }
  return { values, base };
}
