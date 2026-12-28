import { and, asc, eq, exists, inArray, notExists, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  examOrders,
  observationCodeReferenceRanges,
  observationCodes,
  observationPanelMembers,
  observationPanels,
  observations,
  patients,
} from "@/db/schema";
import type { ExamOrder } from "@/db/schema";
import type { ExamOrderStatus } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { BR_EXAMS_CATALOG } from "@/lib/catalogs/br-clinical-catalogs";
import { EXAM_CATALOG_PANELS, LAB_OBSERVATION_CODES } from "./lab-observation-codes";
import { CRITICAL_INTERPRETATIONS, isCriticalInterpretation } from "./lab-critical-values";
import {
  ABNORMAL_INTERPRETATIONS,
  isAbnormalInterpretation,
  selectDefaultRange,
} from "./lab-result-interpretation";
import type { ReferenceRange, ReferenceRangeRow } from "./lab-result-interpretation";
import type {
  ObservationCodeAnswer,
  ObservationInterpretation,
  ObservationValueType,
} from "./observation-codes";

/**
 * The read side of the lab result table (spec 04, D4): the LAB analytes of the catalog with the
 * patient's default ranges, the panel of an exam order, and the order's current values. Runs on the
 * caller's clinic transaction, after the chart was opened; does not audit.
 */

/** A LAB code of the catalog with its default range rows. */
export interface LabCatalogEntry {
  readonly code: string;
  readonly displayPt: string;
  readonly valueType: ObservationValueType;
  readonly unit: string | null;
  readonly decimals: number | null;
  readonly minPlausible: number | null;
  readonly maxPlausible: number | null;
  readonly answers: readonly ObservationCodeAnswer[] | null;
  readonly isActive: boolean;
  readonly catalogDefault: ReferenceRange | null;
  readonly rangeRows: readonly ReferenceRangeRow[];
}

/** The order's current value of one analyte: the last row that nothing superseded. */
export interface CurrentResultValue {
  readonly id: string;
  readonly value: number | null;
  readonly valueCode: string | null;
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly referenceText: string | null;
  readonly interpretation: ObservationInterpretation | null;
  readonly measuredAt: Date;
}

export interface ExamResultAnalyte {
  readonly code: string;
  readonly displayPt: string;
  readonly valueType: ObservationValueType;
  readonly unit: string | null;
  readonly decimals: number | null;
  readonly answers: readonly ObservationCodeAnswer[] | null;
  /** The adult default for the patient's sex (pending clinical validation), `null` without one. */
  readonly defaultRange: ReferenceRange | null;
  readonly current: CurrentResultValue | null;
}

export interface ExamResultEntry {
  /** `null` in the empty table of an external result not recorded yet. */
  readonly examOrder: {
    readonly id: string;
    readonly examName: string;
    readonly status: ExamOrderStatus;
    readonly externalRequest: boolean;
    readonly resultDate: string | null;
  } | null;
  readonly panel: { readonly code: string; readonly displayPt: string } | null;
  /** The panel's analytes in report order; empty without a panel. */
  readonly panelCodes: readonly string[];
  /** Every active LAB analyte, plus any inactive one that holds a current value of the order. */
  readonly analytes: readonly ExamResultAnalyte[];
  /** "Valores alterados": some current value reads HIGH, LOW, CRITICAL_* or ABNORMAL. */
  readonly hasAbnormalValues: boolean;
  /** "Valor crítico": some current value is beyond a panic limit (ticket 21, L3). */
  readonly hasCriticalValues: boolean;
}

/** The shipped order of the LAB analytes (by panel, as a lab report lists them). */
const LAB_ORDER: ReadonlyMap<string, number> = new Map(
  LAB_OBSERVATION_CODES.map((seed, index) => [seed.code, index]),
);

function rangeOf(
  low: number | null,
  high: number | null,
  text: string | null,
): ReferenceRange | null {
  return low === null && high === null && text === null ? null : { low, high, text };
}

/** Every LAB code of the catalog, keyed by code, in the catalog's own order. */
export async function loadLabCatalog(tx: TenantTx): Promise<ReadonlyMap<string, LabCatalogEntry>> {
  const codes = (
    await tx
      .select()
      .from(observationCodes)
      .where(eq(observationCodes.category, "LAB"))
      .orderBy(asc(observationCodes.code))
  ).sort(
    (a, b) => (LAB_ORDER.get(a.code) ?? LAB_ORDER.size) - (LAB_ORDER.get(b.code) ?? LAB_ORDER.size),
  );
  const ranges = await tx
    .select()
    .from(observationCodeReferenceRanges)
    .innerJoin(observationCodes, eq(observationCodes.code, observationCodeReferenceRanges.code))
    .where(eq(observationCodes.category, "LAB"));
  const catalog = new Map<string, LabCatalogEntry>();
  for (const code of codes) {
    catalog.set(code.code, {
      code: code.code,
      displayPt: code.displayPt,
      valueType: code.valueType,
      unit: code.ucum,
      decimals: code.decimals,
      minPlausible: code.minPlausible,
      maxPlausible: code.maxPlausible,
      answers: code.answers,
      isActive: code.isActive,
      catalogDefault: rangeOf(
        code.defaultReferenceLow,
        code.defaultReferenceHigh,
        code.defaultReferenceText,
      ),
      rangeRows: ranges
        .filter((row) => row.observation_code_reference_ranges.code === code.code)
        .map(({ observation_code_reference_ranges: row }) => ({
          biologicalSex: row.biologicalSex,
          ageFromDays: row.ageFromDays,
          ageToDays: row.ageToDays,
          low: row.referenceLow,
          high: row.referenceHigh,
          text: row.referenceText,
        })),
    });
  }
  return catalog;
}

export interface PatientForRanges {
  readonly biologicalSex: string;
  readonly ageInDays: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The patient's sex and age in days on `at`, which pick the default ranges. */
export async function loadPatientForRanges(
  tx: TenantTx,
  patientId: string,
  at: Date,
): Promise<PatientForRanges> {
  const [patient] = await tx
    .select({ biologicalSex: patients.biologicalSex, birthDate: patients.birthDate })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
  if (patient === undefined) {
    return { biologicalSex: "UNKNOWN", ageInDays: null };
  }
  const born = patient.birthDate === null ? null : Date.parse(`${patient.birthDate}T00:00:00Z`);
  return {
    biologicalSex: patient.biologicalSex,
    ageInDays:
      born === null || Number.isNaN(born) ? null : Math.floor((at.getTime() - born) / DAY_MS),
  };
}

export function defaultRangeFor(
  entry: LabCatalogEntry,
  patient: PatientForRanges,
): ReferenceRange | null {
  return selectDefaultRange(entry.rangeRows, patient, entry.catalogDefault);
}

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

/**
 * The panel of an exam order: the panel its `BR_EXAMS_CATALOG` entry points to, else the active
 * panel whose name is the exam's. `null` for an exam without a panel (loose analytes).
 */
export async function loadExamPanel(
  tx: TenantTx,
  examName: string,
): Promise<{
  readonly code: string;
  readonly displayPt: string;
  readonly members: readonly string[];
} | null> {
  const name = normalizeName(examName);
  const catalogItem = BR_EXAMS_CATALOG.find((item) => normalizeName(item.name) === name);
  const mappedCode = catalogItem === undefined ? undefined : EXAM_CATALOG_PANELS[catalogItem.id];
  const panels = await tx
    .select()
    .from(observationPanels)
    .where(eq(observationPanels.isActive, true));
  const panel = panels.find((candidate) =>
    mappedCode !== undefined
      ? candidate.code === mappedCode
      : normalizeName(candidate.displayPt) === name,
  );
  if (panel === undefined) {
    return null;
  }
  const members = await tx
    .select({ code: observationPanelMembers.observationCode })
    .from(observationPanelMembers)
    .where(eq(observationPanelMembers.panelCode, panel.code))
    .orderBy(asc(observationPanelMembers.position));
  return {
    code: panel.code,
    displayPt: panel.displayPt,
    members: members.map((member) => member.code),
  };
}

/**
 * The order's current value per code: rows no correction superseded. A retraction (no value) is
 * current too, and means the analyte has no value.
 */
export async function selectCurrentOrderValues(
  tx: TenantTx,
  examOrderId: string,
): Promise<Map<string, CurrentResultValue>> {
  const correction = alias(observations, "correction");
  const rows = await tx
    .select({
      id: observations.id,
      code: observations.code,
      value: observations.value,
      valueCode: observations.valueCode,
      referenceLow: observations.referenceLow,
      referenceHigh: observations.referenceHigh,
      referenceText: observations.referenceText,
      interpretation: observations.interpretation,
      measuredAt: observations.measuredAt,
    })
    .from(observations)
    .where(
      and(
        eq(observations.examOrderId, examOrderId),
        notExists(
          tx
            .select({ id: correction.id })
            .from(correction)
            .where(eq(correction.supersedesId, observations.id)),
        ),
      ),
    );
  return new Map(rows.map(({ code, ...row }) => [code, row]));
}

/**
 * `true` when some current value of the `exam_orders` row of the outer query reads HIGH, LOW,
 * CRITICAL_* or ABNORMAL ("Valores alterados"), for lists that select exam orders (the inbox).
 */
export function examOrderHasAbnormalValues(tx: TenantTx): SQL<boolean> {
  return examOrderHasValuesReading(tx, ABNORMAL_INTERPRETATIONS, "abnormal");
}

/** `true` when some current value of the outer `exam_orders` row is critical ("Valor crítico", L3). */
export function examOrderHasCriticalValues(tx: TenantTx): SQL<boolean> {
  return examOrderHasValuesReading(tx, CRITICAL_INTERPRETATIONS, "critical");
}

/**
 * Codes of the order's current (non-superseded) values that read `CRITICAL_LOW` or
 * `CRITICAL_HIGH`, sorted for deterministic audit metadata. Never returns values (zero PHI).
 */
export async function selectCurrentCriticalAnalyteCodes(
  tx: TenantTx,
  examOrderId: string,
): Promise<readonly string[]> {
  const correction = alias(observations, "critical_code_correction");
  const rows = await tx
    .selectDistinct({ code: observations.code })
    .from(observations)
    .where(
      and(
        eq(observations.examOrderId, examOrderId),
        inArray(observations.interpretation, [...CRITICAL_INTERPRETATIONS]),
        notExists(
          tx
            .select({ id: correction.id })
            .from(correction)
            .where(eq(correction.supersedesId, observations.id)),
        ),
      ),
    )
    .orderBy(asc(observations.code));
  return rows.map((row) => row.code);
}

function examOrderHasValuesReading(
  tx: TenantTx,
  interpretations: readonly ObservationInterpretation[],
  name: string,
): SQL<boolean> {
  const value = alias(observations, `${name}_value`);
  const correction = alias(observations, `${name}_value_correction`);
  return sql<boolean>`${exists(
    tx
      .select({ id: value.id })
      .from(value)
      .where(
        and(
          eq(value.examOrderId, examOrders.id),
          inArray(value.interpretation, [...interpretations]),
          notExists(
            tx
              .select({ id: correction.id })
              .from(correction)
              .where(eq(correction.supersedesId, value.id)),
          ),
        ),
      ),
  )}`;
}

function hasValue(current: CurrentResultValue): boolean {
  return current.value !== null || current.valueCode !== null;
}

/**
 * The result table of an exam order for the doctor; without `order`, the empty table of an external
 * result of `examName` that is not recorded yet ("Registrar resultado externo").
 */
export async function buildExamResultEntry(
  tx: TenantTx,
  target:
    | { readonly order: ExamOrder }
    | { readonly order: null; readonly patientId: string; readonly examName: string },
): Promise<ExamResultEntry> {
  const { order } = target;
  const patientId = order === null ? target.patientId : order.patientId;
  const examName = order === null ? target.examName : order.examName;
  const catalog = await loadLabCatalog(tx);
  const patient = await loadPatientForRanges(tx, patientId, new Date());
  const panel = await loadExamPanel(tx, examName);
  const currents =
    order === null
      ? new Map<string, CurrentResultValue>()
      : await selectCurrentOrderValues(tx, order.id);

  const analytes: ExamResultAnalyte[] = [];
  for (const entry of catalog.values()) {
    const current = currents.get(entry.code);
    const shown = current !== undefined && hasValue(current) ? current : null;
    if (!entry.isActive && shown === null) {
      continue;
    }
    analytes.push({
      code: entry.code,
      displayPt: entry.displayPt,
      valueType: entry.valueType,
      unit: entry.unit,
      decimals: entry.decimals,
      answers: entry.answers,
      defaultRange: defaultRangeFor(entry, patient),
      current: shown,
    });
  }
  return {
    examOrder:
      order === null
        ? null
        : {
            id: order.id,
            examName: order.examName,
            status: order.status,
            externalRequest: order.externalRequest,
            resultDate: order.resultDate,
          },
    panel: panel === null ? null : { code: panel.code, displayPt: panel.displayPt },
    panelCodes: panel?.members ?? [],
    analytes,
    hasAbnormalValues: analytes.some((analyte) =>
      isAbnormalInterpretation(analyte.current?.interpretation ?? null),
    ),
    hasCriticalValues: analytes.some((analyte) =>
      isCriticalInterpretation(analyte.current?.interpretation ?? null),
    ),
  };
}
