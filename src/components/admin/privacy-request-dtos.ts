import { z } from "zod";
import {
  DATA_SUBJECT_REQUEST_STATUSES,
  DATA_SUBJECT_RIGHT_TYPES,
} from "@/lib/privacy/data-subject-request-kinds";

export const dataSubjectRequestDtoSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientFullName: z.string(),
  patientSocialName: z.string().nullable(),
  patientCpf: z.string().nullable(),
  rightType: z.enum(DATA_SUBJECT_RIGHT_TYPES),
  status: z.enum(DATA_SUBJECT_REQUEST_STATUSES),
  requestedAt: z.string(),
  dueAt: z.string(),
  identityVerifiedAt: z.string().nullable(),
  identityVerificationMethod: z.string().nullable(),
  requestNotes: z.string().nullable(),
  responseSummary: z.string().nullable(),
  respondedAt: z.string().nullable(),
  createdByUserId: z.string(),
  createdByName: z.string(),
  handledByUserId: z.string().nullable(),
  handledByName: z.string().nullable(),
  updatedAt: z.string(),
  isOverdue: z.boolean(),
  isDueSoon: z.boolean(),
  daysRemaining: z.number(),
});

export type DataSubjectRequestDto = z.infer<typeof dataSubjectRequestDtoSchema>;

export const dataSubjectRequestListResponseSchema = z.object({
  data: z.array(dataSubjectRequestDtoSchema),
  summary: z.object({
    openCount: z.number(),
    inProgressCount: z.number(),
    overdueCount: z.number(),
  }),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
  }),
});

export type DataSubjectRequestListResponse = z.infer<typeof dataSubjectRequestListResponseSchema>;

export const dataSubjectRequestMutationResponseSchema = z.object({
  data: dataSubjectRequestDtoSchema,
});

export const patientPickerItemSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  socialName: z.string().nullable(),
  cpf: z.string().nullable(),
  birthDate: z.string().optional(),
});

export type PatientPickerItem = z.infer<typeof patientPickerItemSchema>;

export const patientPickerResponseSchema = z.object({
  data: z.array(patientPickerItemSchema),
});

export function formatCpfMasked(cpf: string | null): string {
  if (cpf === null) return "Sem CPF";
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) return cpf;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function formatDateShortBahia(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function displayPatientName(patient: {
  readonly patientFullName: string;
  readonly patientSocialName: string | null;
}): string {
  const social = patient.patientSocialName?.trim() ?? "";
  return social.length > 0 ? social : patient.patientFullName;
}
