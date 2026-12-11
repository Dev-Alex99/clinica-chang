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
    activeClasses: "border-emerald-600 bg-emerald-600 text-white",
  },
  {
    value: "ABNORMAL",
    label: "Alterado",
    activeClasses: "border-amber-600 bg-amber-600 text-white",
  },
  {
    value: "INCONCLUSIVE",
    label: "Inconclusivo",
    activeClasses: "border-slate-600 bg-slate-600 text-white",
  },
];

export const CLASSIFICATION_LABELS: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "Normal",
  ABNORMAL: "Alterado",
  INCONCLUSIVE: "Inconclusivo",
};

export const CLASSIFICATION_BADGE_CLASSES: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "border-emerald-200 bg-emerald-50 text-emerald-800",
  ABNORMAL: "border-amber-300 bg-amber-50 text-amber-900",
  INCONCLUSIVE: "border-slate-300 bg-slate-100 text-slate-700",
};
