import { z } from "zod";
import type { BiologicalSex, EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import type { CouncilType } from "@/lib/auth/roles";

/** DTO schemas, form state and formatting helpers of the psychology encounter workspace. */

export interface PsychologyWorkspaceActor {
  readonly councilType: CouncilType | null;
  readonly councilNumber: string | null;
}

export interface PsychologyWorkspaceEncounter {
  readonly id: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly status: EncounterStatus;
  readonly version: number;
  readonly queueNumber: string;
  readonly priorityLevel: EncounterPriority;
  readonly checkedInAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly roomCode: string;
  readonly roomName: string;
  readonly specialtyName: string;
}

export interface PsychologyWorkspacePatient {
  readonly id: string;
  readonly fullName: string;
  readonly socialName: string | null;
  readonly birthDate: string;
  readonly cpfFormatted: string | null;
  readonly biologicalSex: BiologicalSex;
  readonly phone: string;
}

export const BAHIA_TIMEZONE = "America/Bahia";

export const psychologyAddendumDtoSchema = z.object({
  id: z.string().uuid(),
  psychologyRecordId: z.string().uuid(),
  psychologistId: z.string().uuid(),
  content: z.string(),
  reason: z.string().nullable(),
  contentHash: z.string(),
  createdAt: z.string(),
});

export const psychologyContentDtoSchema = z.object({
  schemaVersion: z.literal(1),
  sessionNumber: z.number().int().nullable().optional(),
  demandOrComplaint: z.string(),
  sessionEvolution: z.string(),
  therapeuticPlan: z.string().nullable().optional(),
  interventions: z.string().nullable().optional(),
  riskAssessment: z.string().nullable().optional(),
  nextSessionFocus: z.string().nullable().optional(),
});

export const psychologyRecordDtoSchema = z.object({
  id: z.string().uuid(),
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  psychologistId: z.string().uuid(),
  sessionNumber: z.number().int().nullable(),
  content: psychologyContentDtoSchema,
  multidisciplinarySummary: z.string().nullable(),
  status: z.enum(["DRAFT", "SIGNED"]),
  signedAt: z.string().nullable(),
  contentHash: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  addendums: z.array(psychologyAddendumDtoSchema),
});

export type PsychologyRecordDto = z.infer<typeof psychologyRecordDtoSchema>;

export const psychologyRecordsListResponseSchema = z.object({
  data: z.array(psychologyRecordDtoSchema),
});

export const singlePsychologyRecordResponseSchema = z.object({
  data: psychologyRecordDtoSchema,
});

export const singleAddendumResponseSchema = z.object({
  data: psychologyAddendumDtoSchema,
});

export const documentPayloadDtoSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().optional(),
  body: z.string(),
  purpose: z.string().optional(),
  attendanceDate: z.string().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  observations: z.string().optional(),
  releasedForReception: z.boolean().optional(),
});

export const clinicalDocumentDtoSchema = z.object({
  id: z.string().uuid(),
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  professionalId: z.string().uuid(),
  documentType: z.string(),
  verificationCode: z.string(),
  issuedAt: z.string(),
  payload: documentPayloadDtoSchema,
});

export type ClinicalDocumentDto = z.infer<typeof clinicalDocumentDtoSchema>;

export const documentsListResponseSchema = z.object({
  data: z.array(clinicalDocumentDtoSchema),
});

export const createdDocumentResponseSchema = z.object({
  data: clinicalDocumentDtoSchema,
});

export const transitionResponseSchema = z.object({
  data: z.object({
    id: z.string().uuid(),
    status: z.enum(["WAITING", "CALLED", "IN_PROGRESS", "FINISHED", "CANCELLED", "NO_SHOW"]),
    version: z.number().int().positive(),
    startedAt: z.string().nullable().optional(),
    finishedAt: z.string().nullable().optional(),
  }),
});

export const apiErrorSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
  detail: z.string().optional(),
});

export interface SessionFormState {
  sessionNumber: string;
  demandOrComplaint: string;
  sessionEvolution: string;
  therapeuticPlan: string;
  interventions: string;
  riskAssessment: string;
  nextSessionFocus: string;
  multidisciplinarySummary: string;
}

export interface FeedbackBanner {
  readonly kind: "success" | "error" | "info";
  readonly message: string;
}

export const ENCOUNTER_STATUS_LABELS: Readonly<Record<EncounterStatus, string>> = {
  WAITING: "Aguardando",
  CALLED: "Chamado",
  IN_PROGRESS: "Em Atendimento",
  FINISHED: "Finalizado",
  CANCELLED: "Cancelado",
  NO_SHOW: "Não Compareceu",
};

export const BIOLOGICAL_SEX_LABELS: Readonly<Record<BiologicalSex, string>> = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Não informado",
};

export function formatDateTimeBahia(isoString: string | null): string {
  if (isoString === null) {
    return "—";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function getTodayBahiaIsoDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BAHIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function formatDateOnlyPtBr(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function calculateAgeYears(birthDateStr: string): number | null {
  const parts = birthDateStr.split("-");
  if (parts.length !== 3) {
    return null;
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    return null;
  }
  const today = new Date();
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

export function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (!parsed.success) {
    return fallback;
  }
  if (parsed.data.error?.message !== undefined && parsed.data.error.message.length > 0) {
    return parsed.data.error.message;
  }
  if (parsed.data.detail !== undefined && parsed.data.detail.length > 0) {
    return parsed.data.detail;
  }
  return fallback;
}

export function buildEmptyForm(suggestedSessionNumber: number | null): SessionFormState {
  return {
    sessionNumber: suggestedSessionNumber !== null ? String(suggestedSessionNumber) : "",
    demandOrComplaint: "",
    sessionEvolution: "",
    therapeuticPlan: "",
    interventions: "",
    riskAssessment: "",
    nextSessionFocus: "",
    multidisciplinarySummary: "",
  };
}

export function populateFormFromRecord(record: PsychologyRecordDto): SessionFormState {
  return {
    sessionNumber: record.sessionNumber !== null ? String(record.sessionNumber) : "",
    demandOrComplaint: record.content.demandOrComplaint,
    sessionEvolution: record.content.sessionEvolution,
    therapeuticPlan: record.content.therapeuticPlan ?? "",
    interventions: record.content.interventions ?? "",
    riskAssessment: record.content.riskAssessment ?? "",
    nextSessionFocus: record.content.nextSessionFocus ?? "",
    multidisciplinarySummary: record.multidisciplinarySummary ?? "",
  };
}

export function parseOptionalSessionNumber(raw: string): number | null | "INVALID" {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
    return "INVALID";
  }
  return parsed;
}

/** The fields of a draft save (POST or PATCH) for the on-screen form, trimmed. */
export function draftSavePayload(form: SessionFormState, sessionNumber: number | null) {
  const textOrNull = (text: string): string | null => (text.trim().length > 0 ? text.trim() : null);
  return {
    sessionNumber,
    content: {
      schemaVersion: 1 as const,
      sessionNumber,
      demandOrComplaint: form.demandOrComplaint.trim(),
      sessionEvolution: form.sessionEvolution.trim(),
      therapeuticPlan: textOrNull(form.therapeuticPlan),
      interventions: textOrNull(form.interventions),
      riskAssessment: textOrNull(form.riskAssessment),
      nextSessionFocus: textOrNull(form.nextSessionFocus),
    },
    multidisciplinarySummary: textOrNull(form.multidisciplinarySummary),
  };
}

/** `GET /api/v1/psychology-records/carry-over`: the focus planned in the last signed session. */
export const psychologyCarryOverResponseSchema = z.object({
  data: z
    .object({
      sourceRecordId: z.string().uuid(),
      sessionNumber: z.number().int().nullable(),
      signedAt: z.string(),
      nextSessionFocus: z.string().nullable(),
    })
    .nullable(),
});

export type PsychologyCarryOverDto = NonNullable<
  z.infer<typeof psychologyCarryOverResponseSchema>["data"]
>;

/** `dd/mm/aaaa` of an instant, in the clinic's timezone. */
export function formatDateBahia(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

/** The number proposed for a new session: the psychologist's last one plus one. */
export function nextSessionNumber(records: readonly PsychologyRecordDto[]): number {
  return records.reduce((last, record) => Math.max(last, record.sessionNumber ?? 0), 0) + 1;
}
