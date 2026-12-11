import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { lockExamOrder, lockPatient } from "@/db/row-locks";
import { examOrders, observations } from "@/db/schema";
import type { ExamOrder } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { BR_EXAMS_CATALOG } from "@/lib/catalogs/br-clinical-catalogs";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { ClinicalValidationError } from "./clinical-errors";
import {
  buildExamResultEntry,
  defaultRangeFor,
  loadExamPanel,
  loadLabCatalog,
  loadPatientForRanges,
  selectCurrentOrderValues,
} from "./exam-result-entry";
import type { CurrentResultValue, ExamResultEntry, LabCatalogEntry } from "./exam-result-entry";
import { ExamOrderNotFoundError, examOrderIdParamSchema } from "./exam-orders-service";
import { labCriticalLimits } from "./lab-critical-values";
import { labUnitLabel } from "./lab-observation-codes";
import { interpretObservation } from "./lab-result-interpretation";
import { OBSERVATION_INTERPRETATIONS } from "./observation-codes";
import type { ObservationInterpretation } from "./observation-codes";

export type { ExamResultEntry } from "./exam-result-entry";

/**
 * Lab results per analyte (spec 04, D4; OD10): the doctor types the values of a received exam into
 * a table; each becomes an `observations` row of source `EXAM_RESULT` with the order as its origin,
 * the range it was read against and its interpretation. Only a doctor with an active CRM writes or
 * reads them here: reception keeps attaching the PDF without seeing values.
 */

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalBound = z
  .number({ invalid_type_error: "Faixa de referência inválida." })
  .finite()
  .nullable()
  .optional();

const resultValueSchema = z.object({
  code: z.string().trim().min(1, "Analito inválido.").max(40, "Analito inválido."),
  value: z
    .number({ invalid_type_error: "Valor inválido." })
    .finite("Valor inválido.")
    .nullable()
    .optional(),
  valueCode: z.string().trim().min(1).max(40).nullable().optional(),
  /** The UCUM unit shown next to the field; when sent it must be the analyte's (ticket 21, L2). */
  unit: z.string().trim().max(20, "Unidade inválida.").nullable().optional(),
  /** The range printed by the lab when the doctor typed it; omitted: the catalog default. */
  referenceLow: optionalBound,
  referenceHigh: optionalBound,
  referenceText: z
    .string()
    .trim()
    .max(200, "Referência deve ter no máximo 200 caracteres.")
    .nullable()
    .optional(),
  /** The doctor's own reading, over the computed one. */
  interpretation: z
    .enum(OBSERVATION_INTERPRETATIONS, { message: "Interpretação inválida." })
    .nullable()
    .optional(),
});

export const recordExamResultValuesSchema = z.object({
  collectedAt: z.string().regex(ISO_DATE_REGEX, "Data da coleta deve estar no formato AAAA-MM-DD."),
  values: z
    .array(resultValueSchema)
    .min(1, "Informe ao menos um valor.")
    .max(80, "Valores demais em um só envio.")
    .refine((values) => new Set(values.map((value) => value.code)).size === values.length, {
      message: "Cada analito aparece uma única vez.",
    }),
});

export const recordExternalExamResultSchema = recordExamResultValuesSchema.extend({
  examName: z
    .string()
    .trim()
    .min(2, "Nome do exame é obrigatório.")
    .max(200, "Nome do exame deve ter no máximo 200 caracteres."),
});

export type RecordExamResultValuesInput = z.input<typeof recordExamResultValuesSchema>;
export type RecordExternalExamResultInput = z.input<typeof recordExternalExamResultSchema>;
type ParsedValues = z.output<typeof recordExamResultValuesSchema>;
type ParsedValue = ParsedValues["values"][number];

/** HTTP 409: values for an exam order that was cancelled. */
export class ExamOrderCancelledError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "EXAM_ORDER_CANCELLED" as const;
  public readonly userMessagePtBr = "Pedido de exame cancelado não recebe valores de resultado.";

  constructor(examOrderId: string) {
    super(`Exam order ${examOrderId} is cancelled`);
    this.name = "ExamOrderCancelledError";
  }
}

function actorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/** Only a doctor with an active CRM and a professional profile: never reception (OD10). */
function assertLabDoctor(actor: AuthActor, action: "read" | "create"): string {
  if (
    actor.isActive !== false &&
    hasRole(actor, "DOCTOR") &&
    hasActiveCouncil(actor, "CRM") &&
    actor.professionalId !== null
  ) {
    return actor.professionalId;
  }
  throw new AuthorizationError({
    actorId: actor.userId,
    resource: "medical_documents",
    action,
    userMessagePtBr: "Apenas médicos com CRM ativo registram e consultam valores de exames.",
  });
}

/** The values carry the day of collection; noon in America/Bahia keeps that day in any zone. */
function collectedAtInstant(collectedAt: string): Date {
  return new Date(`${collectedAt}T12:00:00-03:00`);
}

/** numeric(7, 2): what the column keeps, so a resubmission compares equal. */
function toColumn(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Math.round(value * 100) / 100;
}

function formatBound(value: number | null): string {
  return value === null ? "?" : String(value).replace(".", ",");
}

interface PlannedRow {
  readonly code: string;
  readonly value: number | null;
  readonly valueCode: string | null;
  readonly unit: string;
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly referenceText: string | null;
  readonly interpretation: ObservationInterpretation | null;
  readonly supersedesId: string | null;
}

/** 422 for a value the catalog refuses, in pt-BR with the analyte's name. */
function checkedValue(
  entry: LabCatalogEntry,
  input: ParsedValue,
): { value: number | null; valueCode: string | null } {
  const value = toColumn(input.value);
  const valueCode = input.valueCode ?? null;
  if (value === null && valueCode === null) {
    return { value: null, valueCode: null };
  }
  if (entry.valueType === "QUANTITY") {
    if (value === null || valueCode !== null) {
      throw new ClinicalValidationError(`${entry.displayPt}: informe um valor numérico.`);
    }
    // A value is never read in a unit other than the one the doctor had in front of them (L2).
    if (input.unit !== undefined && input.unit !== entry.unit) {
      throw new ClinicalValidationError(
        `${entry.displayPt}: o valor foi digitado em ${labUnitLabel(input.unit) || "—"}, mas é registrado em ${labUnitLabel(entry.unit) || "—"}. Converta o valor ou confira o laudo.`,
      );
    }
    if (
      (entry.minPlausible !== null && value < entry.minPlausible) ||
      (entry.maxPlausible !== null && value > entry.maxPlausible)
    ) {
      throw new ClinicalValidationError(
        `${entry.displayPt}: valor fora da faixa possível (${formatBound(entry.minPlausible)} a ${formatBound(entry.maxPlausible)}${entry.unit === null ? "" : ` ${entry.unit}`}).`,
      );
    }
    return { value, valueCode: null };
  }
  if (
    entry.valueType === "CODED" &&
    value === null &&
    valueCode !== null &&
    entry.answers?.some((answer) => answer.code === valueCode) === true
  ) {
    return { value: null, valueCode };
  }
  throw new ClinicalValidationError(`${entry.displayPt}: resposta inválida.`);
}

function sameAsCurrent(current: CurrentResultValue, row: PlannedRow, measuredAt: Date): boolean {
  return (
    current.value === row.value &&
    current.valueCode === row.valueCode &&
    current.referenceLow === row.referenceLow &&
    current.referenceHigh === row.referenceHigh &&
    current.referenceText === row.referenceText &&
    current.interpretation === row.interpretation &&
    current.measuredAt.getTime() === measuredAt.getTime()
  );
}

/**
 * Writes the values of a locked exam order: an identical value writes nothing, a different one
 * supersedes the current row (`OBSERVATION_CORRECTED`), an empty one retracts it. A `PENDING`
 * order becomes `RESULT_RECEIVED`, and so does a `REVIEWED` one whose values changed (its review is
 * cleared and `reviewReopened` audited). Audits `EXAM_RESULT_VALUES_RECORDED` with counts only.
 */
async function writeValues(
  tx: TenantTx,
  actor: AuthActor,
  chart: PatientChart,
  order: ExamOrder,
  input: ParsedValues,
  clientMeta: RequestClientMetadata | undefined,
): Promise<ExamResultEntry> {
  if (order.status === "CANCELLED") {
    throw new ExamOrderCancelledError(order.id);
  }
  const catalog = await loadLabCatalog(tx);
  const measuredAt = collectedAtInstant(input.collectedAt);
  const patient = await loadPatientForRanges(tx, order.patientId, measuredAt);
  const currents = await selectCurrentOrderValues(tx, order.id);

  const planned: PlannedRow[] = [];
  let unchanged = 0;
  for (const submitted of input.values) {
    const entry = catalog.get(submitted.code);
    const current = entry === undefined ? undefined : currents.get(entry.code);
    const currentHasValue =
      current !== undefined && (current.value !== null || current.valueCode !== null);
    // A deactivated analyte takes no new value, but a recorded one stays correctable (review I5).
    if (entry === undefined || (!entry.isActive && current === undefined)) {
      throw new ClinicalValidationError("Analito desconhecido ou inativo no catálogo de exames.");
    }
    const { value, valueCode } = checkedValue(entry, submitted);
    if (value === null && valueCode === null) {
      if (current !== undefined && currentHasValue) {
        planned.push({
          code: entry.code,
          value: null,
          valueCode: null,
          unit: entry.unit ?? "",
          referenceLow: null,
          referenceHigh: null,
          referenceText: null,
          interpretation: null,
          supersedesId: current.id,
        });
      }
      continue;
    }
    // The lab's range replaces the catalogue default as a whole: a lab that prints only "> 0,5"
    // has no upper bound, never the default's (review N20).
    const labRange =
      submitted.referenceLow !== undefined ||
      submitted.referenceHigh !== undefined ||
      submitted.referenceText !== undefined;
    const fallback = labRange ? null : defaultRangeFor(entry, patient);
    const referenceLow = labRange ? toColumn(submitted.referenceLow) : (fallback?.low ?? null);
    const referenceHigh = labRange ? toColumn(submitted.referenceHigh) : (fallback?.high ?? null);
    const referenceText = labRange ? (submitted.referenceText ?? null) : (fallback?.text ?? null);
    if (referenceLow !== null && referenceHigh !== null && referenceLow > referenceHigh) {
      throw new ClinicalValidationError(
        `${entry.displayPt}: o limite inferior da referência é maior que o superior.`,
      );
    }
    const row: PlannedRow = {
      code: entry.code,
      value,
      valueCode,
      unit: entry.unit ?? "",
      referenceLow,
      referenceHigh,
      referenceText,
      interpretation:
        submitted.interpretation ??
        interpretObservation({
          valueType: entry.valueType,
          value,
          valueCode,
          referenceLow,
          referenceHigh,
          answers: entry.answers,
          decimals: entry.decimals,
          critical: labCriticalLimits(entry.code),
        }),
      supersedesId: current?.id ?? null,
    };
    if (current !== undefined && sameAsCurrent(current, row, measuredAt)) {
      unchanged += 1;
      continue;
    }
    planned.push(row);
  }

  const written =
    planned.length === 0
      ? []
      : await tx
          .insert(observations)
          .values(
            planned.map((row) => ({
              ...row,
              patientId: order.patientId,
              encounterId: order.encounterId,
              examOrderId: order.id,
              measuredAt,
              effectiveDatePrecision: "DAY" as const,
              source: "EXAM_RESULT" as const,
              recordedByUserId: actor.userId,
            })),
          )
          .returning({
            id: observations.id,
            code: observations.code,
            supersedesId: observations.supersedesId,
          });

  // A changed value on a reviewed order invalidates the review: the order goes back to the
  // requester's inbox as "Resultado a revisar" (review I6).
  const reviewReopened = order.status === "REVIEWED" && written.length > 0;
  const status = order.status === "PENDING" || reviewReopened ? "RESULT_RECEIVED" : order.status;
  let saved = order;
  if (written.length > 0 || status !== order.status || order.resultDate === null) {
    const [updated] = await tx
      .update(examOrders)
      .set({
        status,
        resultDate: order.resultDate ?? input.collectedAt,
        recordedByUserId: actor.userId,
        updatedAt: new Date(),
        ...(reviewReopened ? { reviewedByProfessionalId: null, reviewedAt: null } : {}),
      })
      .where(eq(examOrders.id, order.id))
      .returning();
    saved = updated ?? order;
  }

  const audit = {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    patientId: order.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
  };
  const corrections = written.filter((row) => row.supersedesId !== null);
  for (const correction of corrections) {
    await recordAuditEvent(tx, {
      ...audit,
      action: "OBSERVATION_CORRECTED",
      resourceType: "observation",
      resourceId: correction.id,
      metadata: {
        code: correction.code,
        supersedesId: correction.supersedesId,
        examOrderId: order.id,
        source: "EXAM_RESULT",
        ...chartAccessAuditMetadata(chart),
      },
    });
  }
  await recordAuditEvent(tx, {
    ...audit,
    action: "EXAM_RESULT_VALUES_RECORDED",
    resourceType: "exam_order",
    resourceId: order.id,
    metadata: {
      recordedCount: written.length - corrections.length,
      correctedCount: corrections.length,
      unchangedCount: unchanged,
      previousStatus: order.status,
      status: saved.status,
      ...(reviewReopened
        ? { reviewReopened: true, previousReviewedByProfessionalId: order.reviewedByProfessionalId }
        : {}),
      externalRequest: order.externalRequest,
      ...chartAccessAuditMetadata(chart),
    },
  });
  return buildExamResultEntry(tx, { order: saved });
}

/**
 * The result table of an exam order (`GET`): its panel, the patient's default ranges and the current
 * values. Audited as `OBSERVATIONS_VIEWED` with counts, never a value.
 */
export async function getExamResultEntry(
  scope: TenantScope,
  actor: AuthActor,
  rawExamOrderId: string,
  clientMeta?: RequestClientMetadata,
): Promise<ExamResultEntry> {
  assertLabDoctor(actor, "read");
  const examOrderId = examOrderIdParamSchema.parse(rawExamOrderId);
  return scope.run(async (tx) => {
    const [order] = await tx
      .select()
      .from(examOrders)
      .where(eq(examOrders.id, examOrderId))
      .limit(1);
    if (order === undefined) {
      throw new ExamOrderNotFoundError(examOrderId);
    }
    const chart = await openPatientChart(tx, actor, order.patientId);
    const entry = await buildExamResultEntry(tx, { order });
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRole(actor),
      action: "OBSERVATIONS_VIEWED",
      resourceType: "observation",
      resourceId: null,
      patientId: order.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        examOrderId: order.id,
        resultCount: entry.analytes.filter((analyte) => analyte.current !== null).length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return entry;
  });
}

export const externalExamTemplateQuerySchema = z.object({
  examName: recordExternalExamResultSchema.shape.examName,
});

/**
 * The empty table of an external result (`GET`, "Registrar resultado externo"): the panel of
 * `examName` and the patient's default ranges, before any order exists. Reads no clinical value of
 * the patient, so it audits nothing; it still needs the chart.
 */
export async function getExternalExamResultTemplate(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawQuery: z.input<typeof externalExamTemplateQuerySchema>,
): Promise<ExamResultEntry> {
  assertLabDoctor(actor, "read");
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const { examName } = externalExamTemplateQuerySchema.parse(rawQuery);
  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    return buildExamResultEntry(tx, { order: null, patientId: chart.patientId, examName });
  });
}

/**
 * Records the values of a received exam (`POST`). Takes the order's lock (level 6 of `row-locks.ts`)
 * before reading its current values, so two submissions of the same panel write it once. 404 for an
 * order the clinic does not have, 403 for anyone but a doctor or without chart access, 409 for a
 * cancelled order, 422 for a value the catalog refuses.
 */
export async function recordExamResultValues(
  scope: TenantScope,
  actor: AuthActor,
  rawExamOrderId: string,
  rawInput: RecordExamResultValuesInput,
  clientMeta?: RequestClientMetadata,
): Promise<ExamResultEntry> {
  assertLabDoctor(actor, "create");
  const examOrderId = examOrderIdParamSchema.parse(rawExamOrderId);
  const input = recordExamResultValuesSchema.parse(rawInput);
  return scope.run(async (tx) => {
    const order = await lockExamOrder(tx, examOrderId);
    if (order === null) {
      throw new ExamOrderNotFoundError(examOrderId);
    }
    const chart = await openPatientChart(tx, actor, order.patientId);
    return writeValues(tx, actor, chart, order, input, clientMeta);
  });
}

/**
 * "Registrar resultado externo": a result the patient brought without an order of the clinic. Creates
 * the exam order already `RESULT_RECEIVED`, `external_request`, requested by the doctor recording it,
 * and writes its values in the same transaction. Under the patient's lock, the same exam collected
 * the same day is the same external order, so a double submission records it once.
 */
export async function recordExternalExamResult(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: RecordExternalExamResultInput,
  clientMeta?: RequestClientMetadata,
): Promise<ExamResultEntry> {
  const professionalId = assertLabDoctor(actor, "create");
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const input = recordExternalExamResultSchema.parse(rawInput);
  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    await lockPatient(tx, chart.patientId);
    const [existing] = await tx
      .select({ id: examOrders.id })
      .from(examOrders)
      .where(
        and(
          eq(examOrders.patientId, chart.patientId),
          eq(examOrders.externalRequest, true),
          eq(examOrders.examName, input.examName),
          eq(examOrders.resultDate, input.collectedAt),
          ne(examOrders.status, "CANCELLED"),
        ),
      )
      .limit(1);
    const order = existing === undefined ? null : await lockExamOrder(tx, existing.id);
    if (order !== null) {
      return writeValues(tx, actor, chart, order, input, clientMeta);
    }

    const catalogItem = BR_EXAMS_CATALOG.find((item) => item.name === input.examName);
    const panel = catalogItem === undefined ? await loadExamPanel(tx, input.examName) : null;
    const [created] = await tx
      .insert(examOrders)
      .values({
        id: generateUuidV7(),
        patientId: chart.patientId,
        requestedByProfessionalId: professionalId,
        examName: input.examName,
        examCategory: catalogItem?.category ?? (panel === null ? null : "Laboratorial"),
        status: "RESULT_RECEIVED",
        externalRequest: true,
        resultDate: input.collectedAt,
        recordedByUserId: actor.userId,
      })
      .returning();
    if (created === undefined) {
      throw new Error("External exam order insert returned no row");
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRole(actor),
      action: "EXAM_ORDER_CREATED",
      resourceType: "exam_order",
      resourceId: created.id,
      patientId: chart.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        status: created.status,
        hasEncounter: false,
        hasCategory: created.examCategory !== null,
        externalRequest: true,
      },
    });
    return writeValues(tx, actor, chart, created, input, clientMeta);
  });
}
