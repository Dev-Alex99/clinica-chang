import { z } from "zod";
import { EXAM_ORDER_STATUSES, EXAM_RESULT_CLASSIFICATIONS } from "@/db/schema/enums";
import type { ExamResultClassification } from "@/db/schema/enums";

const examOrderSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  encounterId: z.string().nullable(),
  sourceDocumentId: z.string().nullable(),
  requestedByProfessionalId: z.string(),
  requestedByProfessionalName: z.string(),
  examName: z.string(),
  examCategory: z.string().nullable(),
  clinicalIndication: z.string().nullable(),
  status: z.enum(EXAM_ORDER_STATUSES),
  resultSummary: z.string().nullable(),
  resultClassification: z.enum(EXAM_RESULT_CLASSIFICATIONS).nullable(),
  resultDate: z.string().nullable(),
  resultAttachmentId: z.string().nullable(),
  resultAttachment: z
    .object({ id: z.string(), fileName: z.string(), mimeType: z.string() })
    .nullable(),
  /** A result the patient brought without an order ("Registrar resultado externo"). */
  externalRequest: z.boolean().optional(),
  hasCriticalValues: z.boolean().default(false),
  reviewedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** `GET /api/v1/exam-orders?patientId=`. */
export const examOrdersResponseSchema = z.object({ data: z.array(examOrderSchema) });

export type ExamOrderDto = z.infer<typeof examOrderSchema>;

/** The doctor's reading of a result without per-analyte values (imaging, external reports). */
export const CLASSIFICATION_OPTIONS: readonly {
  readonly value: ExamResultClassification;
  readonly label: string;
  readonly activeClasses: string;
}[] = [
  {
    value: "NORMAL",
    label: "Normal",
    activeClasses: "border-success-600 bg-success-600 text-white",
  },
  {
    value: "ABNORMAL",
    label: "Alterado",
    activeClasses: "border-warning-600 bg-warning-600 text-white",
  },
  {
    value: "INCONCLUSIVE",
    label: "Inconclusivo",
    activeClasses: "border-neutral-600 bg-neutral-600 text-white",
  },
];

export const CLASSIFICATION_LABELS: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "Normal",
  ABNORMAL: "Alterado",
  INCONCLUSIVE: "Inconclusivo",
};

export const CLASSIFICATION_BADGE_CLASSES: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "border-success-200 bg-success-50 text-success-800",
  ABNORMAL: "border-warning-300 bg-warning-50 text-warning-900",
  INCONCLUSIVE: "border-neutral-300 bg-neutral-100 text-neutral-700",
};
