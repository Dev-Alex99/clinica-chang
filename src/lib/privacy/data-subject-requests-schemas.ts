import { z } from "zod";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import {
  DATA_SUBJECT_REQUEST_DUE_SOON_DAYS,
  DATA_SUBJECT_REQUEST_STATUSES,
  DATA_SUBJECT_RIGHT_TYPES,
  isClosedDataSubjectRequestStatus,
} from "./data-subject-request-kinds";
import type { DataSubjectRequestStatus, DataSubjectRightType } from "./data-subject-request-kinds";

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const dataSubjectRequestIdParamSchema = z
  .string()
  .uuid("Identificador de solicitação inválido.");

function optionalTrimmedString(maxLength: number, maxMessage: string) {
  return z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .refine((value) => value === undefined || value === null || value.length <= maxLength, {
      message: maxMessage,
    });
}

export const createDataSubjectRequestSchema = z
  .object({
    patientId: patientIdParamSchema,
    rightType: z.enum(DATA_SUBJECT_RIGHT_TYPES, {
      errorMap: () => ({ message: "Selecione um direito válido previsto no Art. 18 da LGPD." }),
    }),
    requestNotes: optionalTrimmedString(
      2000,
      "O resumo administrativo deve ter no máximo 2.000 caracteres.",
    ),
    identityVerificationMethod: optionalTrimmedString(
      240,
      "O método de verificação de identidade deve ter no máximo 240 caracteres.",
    ),
  })
  .strict();

export type CreateDataSubjectRequestInput = z.input<typeof createDataSubjectRequestSchema>;

const optionalBooleanQuery = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    return typeof value === "boolean" ? value : value === "true";
  });

export const listDataSubjectRequestsQuerySchema = z
  .object({
    status: z
      .enum(DATA_SUBJECT_REQUEST_STATUSES, {
        errorMap: () => ({ message: "Status de solicitação inválido." }),
      })
      .optional(),
    overdue: optionalBooleanQuery,
    patientId: patientIdParamSchema.optional(),
    q: z
      .string()
      .trim()
      .max(120, "A busca deve ter no máximo 120 caracteres.")
      .optional()
      .transform((value) => (value !== undefined && value.length > 0 ? value : undefined)),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export type ListDataSubjectRequestsQuery = z.input<typeof listDataSubjectRequestsQuerySchema>;

export const updateDataSubjectRequestSchema = z
  .object({
    status: z
      .enum(DATA_SUBJECT_REQUEST_STATUSES, {
        errorMap: () => ({ message: "Status de solicitação inválido." }),
      })
      .optional(),
    identityVerified: z.boolean().optional(),
    identityVerificationMethod: optionalTrimmedString(
      240,
      "O método de verificação de identidade deve ter no máximo 240 caracteres.",
    ),
    requestNotes: optionalTrimmedString(
      2000,
      "O resumo administrativo deve ter no máximo 2.000 caracteres.",
    ),
    responseSummary: optionalTrimmedString(
      4000,
      "O resumo da resposta deve ter no máximo 4.000 caracteres.",
    ),
  })
  .strict()
  .refine(
    (data) =>
      data.status !== undefined ||
      data.identityVerified !== undefined ||
      data.identityVerificationMethod !== undefined ||
      data.requestNotes !== undefined ||
      data.responseSummary !== undefined,
    { message: "Informe ao menos um campo para atualizar a solicitação." },
  );

export type UpdateDataSubjectRequestInput = z.input<typeof updateDataSubjectRequestSchema>;

export type DataSubjectRequestConflictCode =
  | "DATA_SUBJECT_REQUEST_ALREADY_CLOSED"
  | "INVALID_STATUS_TRANSITION"
  | "IDENTITY_VERIFICATION_REQUIRED"
  | "IDENTITY_VERIFICATION_METHOD_REQUIRED"
  | "RESPONSE_SUMMARY_REQUIRED";

const CONFLICT_MESSAGES: Readonly<Record<DataSubjectRequestConflictCode, string>> = {
  DATA_SUBJECT_REQUEST_ALREADY_CLOSED:
    "Esta solicitação já foi concluída e não pode mais ser alterada.",
  INVALID_STATUS_TRANSITION: "Transição de status inválida para esta solicitação.",
  IDENTITY_VERIFICATION_REQUIRED:
    "Confirme a identidade do titular (ou representante legal) antes de concluir ou indeferir a solicitação.",
  IDENTITY_VERIFICATION_METHOD_REQUIRED:
    "Informe o método utilizado para verificar a identidade do titular (ex.: documento oficial presencial ou procuração).",
  RESPONSE_SUMMARY_REQUIRED:
    "Informe o resumo da resposta antes de marcar a solicitação como atendida ou indeferida.",
};

export class DataSubjectRequestNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "DATA_SUBJECT_REQUEST_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Solicitação de titular não encontrada.";

  constructor(requestId: string) {
    super(`Data subject request ${requestId} not found`);
    this.name = "DataSubjectRequestNotFoundError";
  }
}

export class DataSubjectRequestConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: DataSubjectRequestConflictCode;
  public readonly userMessagePtBr: string;

  constructor(code: DataSubjectRequestConflictCode) {
    super(`Data subject request conflict: ${code}`);
    this.name = "DataSubjectRequestConflictError";
    this.code = code;
    this.userMessagePtBr = CONFLICT_MESSAGES[code];
  }
}

export interface DataSubjectRequestItem {
  readonly id: string;
  readonly patientId: string;
  readonly patientFullName: string;
  readonly patientSocialName: string | null;
  readonly patientCpf: string | null;
  readonly rightType: DataSubjectRightType;
  readonly status: DataSubjectRequestStatus;
  readonly requestedAt: Date;
  readonly dueAt: Date;
  readonly identityVerifiedAt: Date | null;
  readonly identityVerificationMethod: string | null;
  readonly requestNotes: string | null;
  readonly responseSummary: string | null;
  readonly respondedAt: Date | null;
  readonly createdByUserId: string;
  readonly createdByName: string;
  readonly handledByUserId: string | null;
  readonly handledByName: string | null;
  readonly updatedAt: Date;
  readonly isOverdue: boolean;
  readonly isDueSoon: boolean;
  readonly daysRemaining: number;
}

export interface ListDataSubjectRequestsResult {
  readonly items: readonly DataSubjectRequestItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly summary: {
    readonly openCount: number;
    readonly inProgressCount: number;
    readonly overdueCount: number;
  };
}

export function computeDeadlineFields(
  status: DataSubjectRequestStatus,
  dueAt: Date,
  now: Date,
): { readonly isOverdue: boolean; readonly isDueSoon: boolean; readonly daysRemaining: number } {
  const diffMs = dueAt.getTime() - now.getTime();
  const daysRemaining = Math.ceil(diffMs / MS_PER_DAY);
  if (isClosedDataSubjectRequestStatus(status)) {
    return { isOverdue: false, isDueSoon: false, daysRemaining: 0 };
  }
  const isOverdue = diffMs < 0;
  const isDueSoon = !isOverdue && daysRemaining <= DATA_SUBJECT_REQUEST_DUE_SOON_DAYS;
  return { isOverdue, isDueSoon, daysRemaining };
}
