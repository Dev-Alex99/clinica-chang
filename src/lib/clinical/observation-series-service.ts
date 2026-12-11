import { and, asc, eq, gte, inArray, lte, notExists, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { observationCodes, observations, users } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { OBSERVATION_CATEGORIES, OBSERVATION_CODE_SEEDS } from "./observation-codes";
import type {
  ObservationCategory,
  ObservationInterpretation,
  ObservationSource,
  ObservationValueType,
} from "./observation-codes";
import { bodyMassIndex } from "./vital-sign-codes";

/** The derived BMI series: computed from weight and height at read time, never stored (ADR 0002). */
export const BMI_SERIES_CODE = "BMI";

const BMI_DISPLAY_PT = "IMC (kg/m²)";
const BMI_UNIT = "kg/m2";

export const observationSeriesOptionsSchema = z.object({
  codes: z.array(z.string().trim().min(1).max(40)).min(1).max(100).optional(),
  category: z
    .enum(OBSERVATION_CATEGORIES, { message: "Categoria de observação inválida." })
    .optional(),
  from: z.string().datetime({ offset: true, message: "Data inicial inválida." }).optional(),
  to: z.string().datetime({ offset: true, message: "Data final inválida." }).optional(),
});

export type ObservationSeriesOptions = z.input<typeof observationSeriesOptionsSchema>;
type ParsedSeriesOptions = z.output<typeof observationSeriesOptionsSchema>;

export interface ObservationPoint {
  /** `null` for a derived point, which has no row. */
  readonly id: string | null;
  readonly measuredAt: Date;
  readonly value: number | null;
  readonly valueText: string | null;
  readonly valueCode: string | null;
  readonly valueDate: string | null;
  readonly unit: string;
  readonly source: ObservationSource;
  readonly interpretation: ObservationInterpretation | null;
  /** The range snapshot the value was read against. */
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly referenceText: string | null;
  readonly qualifier: string | null;
  /** The exam order a lab value was recorded on (`EXAM_RESULT`); `null` for any other source. */
  readonly examOrderId: string | null;
  readonly recordedBy: { readonly userId: string; readonly name: string };
}

export interface ObservationReferenceRange {
  readonly low: number | null;
  readonly high: number | null;
  readonly text: string | null;
}

/** One code's current points, oldest first. */
export interface ObservationSeries {
  readonly code: string;
  readonly displayPt: string;
  readonly category: ObservationCategory;
  readonly valueType: ObservationValueType;
  readonly unit: string | null;
  readonly decimals: number | null;
  /** Computed at read time (the BMI); no row of `observations` holds it. */
  readonly derived: boolean;
  /** The latest point's range snapshot, else the catalog default; `null` without either. */
  readonly referenceRange: ObservationReferenceRange | null;
  readonly points: readonly ObservationPoint[];
}

export interface ObservationSeriesResult {
  readonly series: readonly ObservationSeries[];
}

/** Catalog order of the shipped codes; the BMI sits right after the height it comes from. */
const CODE_ORDER: ReadonlyMap<string, number> = new Map(
  OBSERVATION_CODE_SEEDS.flatMap((seed) =>
    seed.code === "HEIGHT" ? [seed.code, BMI_SERIES_CODE] : [seed.code],
  ).map((code, index) => [code, index]),
);

function compareSeries(a: ObservationSeries, b: ObservationSeries): number {
  const byCategory =
    OBSERVATION_CATEGORIES.indexOf(a.category) - OBSERVATION_CATEGORIES.indexOf(b.category);
  if (byCategory !== 0) {
    return byCategory;
  }
  const byCatalog =
    (CODE_ORDER.get(a.code) ?? Number.MAX_SAFE_INTEGER) -
    (CODE_ORDER.get(b.code) ?? Number.MAX_SAFE_INTEGER);
  return byCatalog !== 0 ? byCatalog : a.displayPt.localeCompare(b.displayPt, "pt-BR");
}

function rangeOf(
  low: number | null,
  high: number | null,
  text: string | null,
): ObservationReferenceRange | null {
  return low === null && high === null && text === null ? null : { low, high, text };
}

/**
 * The BMI of each weight, with the height measured last at or before it (else the first height
 * after it: an adult's height barely changes). Same rounding as the vital signs card.
 */
function bmiSeries(
  weight: ObservationSeries | undefined,
  height: ObservationSeries | undefined,
): ObservationSeries | null {
  if (weight === undefined || height === undefined) {
    return null;
  }
  const heights = height.points.filter((point) => point.value !== null);
  const points: ObservationPoint[] = [];
  for (const point of weight.points) {
    const heightPoint =
      heights.findLast(
        (candidate) => candidate.measuredAt.getTime() <= point.measuredAt.getTime(),
      ) ?? heights[0];
    const bmi = bodyMassIndex(point.value, heightPoint?.value);
    if (bmi === null) {
      continue;
    }
    points.push({
      ...point,
      id: null,
      value: bmi,
      unit: BMI_UNIT,
      interpretation: null,
      referenceLow: null,
      referenceHigh: null,
      referenceText: null,
      qualifier: null,
    });
  }
  return points.length === 0
    ? null
    : {
        code: BMI_SERIES_CODE,
        displayPt: BMI_DISPLAY_PT,
        category: weight.category,
        valueType: "QUANTITY",
        unit: BMI_UNIT,
        decimals: 1,
        derived: true,
        referenceRange: null,
        points,
      };
}

function storedCodesFor(codes: readonly string[] | undefined): readonly string[] | undefined {
  if (codes === undefined || !codes.includes(BMI_SERIES_CODE)) {
    return codes;
  }
  return [...new Set([...codes.filter((code) => code !== BMI_SERIES_CODE), "WEIGHT", "HEIGHT"])];
}

/**
 * Per code, the patient's current observations (no superseded row, no retraction), oldest first,
 * with their origin, author, range and interpretation, plus the derived series that are never
 * stored (BMI). A series exists only for a code with at least one current point. Runs on the
 * caller's clinic transaction through an open chart and does not audit.
 */
export async function selectObservationSeries(
  tx: TenantTx,
  chart: PatientChart,
  options: ParsedSeriesOptions = {},
): Promise<ObservationSeries[]> {
  const correction = alias(observations, "correction");
  const storedCodes = storedCodesFor(options.codes);
  const conditions: SQL[] = [
    eq(observations.patientId, chart.patientId),
    // A retraction has no value: it removes the row it supersedes and is no point itself.
    sql`num_nonnulls(${observations.value}, ${observations.valueText}, ${observations.valueCode}, ${observations.valueDate}) > 0`,
    notExists(
      tx
        .select({ id: correction.id })
        .from(correction)
        .where(eq(correction.supersedesId, observations.id)),
    ),
  ];
  if (storedCodes !== undefined) {
    conditions.push(inArray(observations.code, [...storedCodes]));
  }
  if (options.category !== undefined) {
    conditions.push(eq(observationCodes.category, options.category));
  }
  if (options.from !== undefined) {
    conditions.push(gte(observations.measuredAt, new Date(options.from)));
  }
  if (options.to !== undefined) {
    conditions.push(lte(observations.measuredAt, new Date(options.to)));
  }

  const rows = await tx
    .select({
      id: observations.id,
      code: observations.code,
      measuredAt: observations.measuredAt,
      value: observations.value,
      valueText: observations.valueText,
      valueCode: observations.valueCode,
      valueDate: observations.valueDate,
      unit: observations.unit,
      source: observations.source,
      interpretation: observations.interpretation,
      referenceLow: observations.referenceLow,
      referenceHigh: observations.referenceHigh,
      referenceText: observations.referenceText,
      qualifier: observations.qualifier,
      examOrderId: observations.examOrderId,
      recordedByUserId: observations.recordedByUserId,
      recordedByName: users.fullName,
      displayPt: observationCodes.displayPt,
      category: observationCodes.category,
      valueType: observationCodes.valueType,
      ucum: observationCodes.ucum,
      decimals: observationCodes.decimals,
      defaultReferenceLow: observationCodes.defaultReferenceLow,
      defaultReferenceHigh: observationCodes.defaultReferenceHigh,
      defaultReferenceText: observationCodes.defaultReferenceText,
    })
    .from(observations)
    .innerJoin(observationCodes, eq(observations.code, observationCodes.code))
    .innerJoin(users, eq(observations.recordedByUserId, users.id))
    .where(and(...conditions))
    .orderBy(asc(observations.code), asc(observations.measuredAt), asc(observations.createdAt));

  const byCode = new Map<
    string,
    {
      series: Omit<ObservationSeries, "points" | "referenceRange">;
      defaultRange: ObservationReferenceRange | null;
      points: ObservationPoint[];
    }
  >();
  for (const row of rows) {
    let entry = byCode.get(row.code);
    if (entry === undefined) {
      entry = {
        series: {
          code: row.code,
          displayPt: row.displayPt,
          category: row.category,
          valueType: row.valueType,
          unit: row.ucum,
          decimals: row.decimals,
          derived: false,
        },
        defaultRange: rangeOf(
          row.defaultReferenceLow,
          row.defaultReferenceHigh,
          row.defaultReferenceText,
        ),
        points: [],
      };
      byCode.set(row.code, entry);
    }
    entry.points.push({
      id: row.id,
      measuredAt: row.measuredAt,
      value: row.value,
      valueText: row.valueText,
      valueCode: row.valueCode,
      valueDate: row.valueDate,
      unit: row.unit,
      source: row.source,
      interpretation: row.interpretation,
      referenceLow: row.referenceLow,
      referenceHigh: row.referenceHigh,
      referenceText: row.referenceText,
      qualifier: row.qualifier,
      examOrderId: row.examOrderId,
      recordedBy: { userId: row.recordedByUserId, name: row.recordedByName },
    });
  }

  const stored: ObservationSeries[] = [...byCode.values()].map(
    ({ series, defaultRange, points }) => {
      const latest = points.at(-1);
      const snapshot =
        latest === undefined
          ? null
          : rangeOf(latest.referenceLow, latest.referenceHigh, latest.referenceText);
      return { ...series, referenceRange: snapshot ?? defaultRange, points };
    },
  );
  const bmi =
    options.codes === undefined || options.codes.includes(BMI_SERIES_CODE)
      ? bmiSeries(
          stored.find((series) => series.code === "WEIGHT"),
          stored.find((series) => series.code === "HEIGHT"),
        )
      : null;
  const requested = options.codes;
  const returned =
    requested === undefined ? stored : stored.filter((series) => requested.includes(series.code));
  return (bmi === null ? returned : [...returned, bmi]).sort(compareSeries);
}

/**
 * The patient's observation series for the "Evolução" tab (spec 04, D3): doctors with chart
 * access only (403 otherwise, 404 for another clinic's patient). Audited as `OBSERVATIONS_VIEWED`
 * with the stored row and code counts, never a value.
 */
export async function listObservationSeries(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawOptions: ObservationSeriesOptions = {},
  clientMeta?: RequestClientMetadata,
): Promise<ObservationSeriesResult> {
  assertAuthorized(actor, "clinical_records", "read");
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const options = observationSeriesOptionsSchema.parse(rawOptions);

  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    const series = await selectObservationSeries(tx, chart, options);
    const stored = series.filter((entry) => !entry.derived);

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
        resultCount: stored.reduce((total, entry) => total + entry.points.length, 0),
        codeCount: stored.length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return { series };
  });
}
