import { z } from "zod";
import { EXAM_ORDER_STATUSES } from "@/db/schema/enums";
import {
  OBSERVATION_INTERPRETATIONS,
  OBSERVATION_VALUE_TYPES,
} from "@/lib/clinical/observation-codes";

const rangeSchema = z.object({
  low: z.number().nullable(),
  high: z.number().nullable(),
  text: z.string().nullable(),
});

const analyteSchema = z.object({
  code: z.string(),
  displayPt: z.string(),
  valueType: z.enum(OBSERVATION_VALUE_TYPES),
  unit: z.string().nullable(),
  decimals: z.number().nullable(),
  answers: z
    .array(z.object({ code: z.string(), labelPt: z.string(), normal: z.boolean().optional() }))
    .nullable(),
  defaultRange: rangeSchema.nullable(),
  current: z
    .object({
      id: z.string(),
      value: z.number().nullable(),
      valueCode: z.string().nullable(),
      referenceLow: z.number().nullable(),
      referenceHigh: z.number().nullable(),
      referenceText: z.string().nullable(),
      interpretation: z.enum(OBSERVATION_INTERPRETATIONS).nullable(),
      measuredAt: z.string(),
    })
    .nullable(),
});

const entrySchema = z.object({
  examOrder: z
    .object({
      id: z.string(),
      examName: z.string(),
      status: z.enum(EXAM_ORDER_STATUSES),
      externalRequest: z.boolean(),
      resultDate: z.string().nullable(),
    })
    .nullable(),
  panel: z.object({ code: z.string(), displayPt: z.string() }).nullable(),
  panelCodes: z.array(z.string()),
  analytes: z.array(analyteSchema),
  hasAbnormalValues: z.boolean(),
  hasCriticalValues: z.boolean(),
});

/** `GET`/`POST /api/v1/exam-orders/:id/result-values` and the external result routes. */
export const examResultEntryResponseSchema = z.object({ data: entrySchema });

export type ExamResultEntryDto = z.infer<typeof entrySchema>;
export type ExamResultAnalyteDto = z.infer<typeof analyteSchema>;

/** One value of the `POST` body. */
export interface ExamResultValuePayload {
  readonly code: string;
  readonly value?: number | null;
  readonly valueCode?: string | null;
  /** The UCUM unit shown beside a quantity; the server refuses another one (ticket 21, L2). */
  readonly unit?: string | null;
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly referenceText: string | null;
}

export interface ExamResultValuesPayload {
  readonly collectedAt: string;
  readonly values: readonly ExamResultValuePayload[];
}
