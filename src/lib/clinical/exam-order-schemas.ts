import { z } from "zod";
import type { ExamOrder } from "@/db/schema";
import { EXAM_ORDER_STATUSES, EXAM_RESULT_CLASSIFICATIONS } from "@/db/schema/enums";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalNullableText = (maxLength: number) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().max(maxLength, `Deve ter no máximo ${maxLength} caracteres.`).nullable().optional(),
  );

const optionalNullableIsoDateSchema = z.preprocess(
  normalizeOptionalText,
  z.string().regex(ISO_DATE_REGEX, "Data deve estar no formato AAAA-MM-DD.").nullable().optional(),
);

const optionalNullableUuidSchema = z.preprocess(
  normalizeOptionalText,
  z.string().uuid("Identificador inválido.").nullable().optional(),
);

export const examOrderIdParamSchema = z.string().uuid("Identificador do pedido de exame inválido.");

export const listExamOrdersQuerySchema = z.object({
  patientId: patientIdParamSchema,
  status: z
    .enum(EXAM_ORDER_STATUSES, {
      errorMap: () => ({ message: "Status do pedido de exame inválido." }),
    })
    .optional(),
});

export const createExamOrderSchema = z.object({
  patientId: patientIdParamSchema,
  encounterId: optionalNullableUuidSchema,
  sourceDocumentId: optionalNullableUuidSchema,
  examName: z
    .string()
    .trim()
    .min(2, "Nome do exame é obrigatório.")
    .max(200, "Nome do exame deve ter no máximo 200 caracteres."),
  examCategory: optionalNullableText(80),
  clinicalIndication: optionalNullableText(2000),
});

export const updateExamOrderSchema = z
  .object({
    status: z
      .enum(["RESULT_RECEIVED", "REVIEWED", "CANCELLED"], {
        errorMap: () => ({ message: "Status de atualização inválido." }),
      })
      .optional(),
    resultSummary: optionalNullableText(4000),
    resultClassification: z
      .enum(EXAM_RESULT_CLASSIFICATIONS, {
        errorMap: () => ({ message: "Classificação do resultado inválida." }),
      })
      .nullable()
      .optional(),
    resultDate: optionalNullableIsoDateSchema,
    resultAttachmentId: optionalNullableUuidSchema,
    acknowledgeCriticalValues: z.literal(true).optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.resultSummary !== undefined ||
      data.resultClassification !== undefined ||
      data.resultDate !== undefined ||
      data.resultAttachmentId !== undefined,
    {
      message: "Informe ao menos um campo para atualização do pedido de exame.",
    },
  );

export type ListExamOrdersInput = z.input<typeof listExamOrdersQuerySchema>;
export type CreateExamOrderInput = z.input<typeof createExamOrderSchema>;
export type UpdateExamOrderInput = z.input<typeof updateExamOrderSchema>;

/**
 * Typed domain error mapped to HTTP 404 Not Found when an exam order does not exist.
 */
export class ExamOrderNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "EXAM_ORDER_NOT_FOUND" as const;
  public readonly examOrderId: string;
  public readonly userMessagePtBr = "Pedido de exame não encontrado.";

  constructor(examOrderId: string) {
    super(`Exam order ${examOrderId} not found`);
    this.name = "ExamOrderNotFoundError";
    this.examOrderId = examOrderId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when an already-reviewed exam order is marked
 * `REVIEWED` again without result edits (e.g., two concurrent inbox reviews).
 */
export class ExamOrderAlreadyReviewedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "EXAM_ORDER_ALREADY_REVIEWED" as const;
  public readonly examOrderId: string;
  public readonly userMessagePtBr = "Este pedido de exame já foi revisado.";

  constructor(examOrderId: string) {
    super(`Exam order ${examOrderId} is already reviewed`);
    this.name = "ExamOrderAlreadyReviewedError";
    this.examOrderId = examOrderId;
  }
}

export interface ExamOrderAttachmentMetadata {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
}

export interface ExamOrderDetail extends ExamOrder {
  readonly requestedByProfessionalName: string;
  readonly resultAttachment: ExamOrderAttachmentMetadata | null;
  readonly hasCriticalValues: boolean;
}
