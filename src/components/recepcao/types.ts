import { z } from "zod";
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  BIOLOGICAL_SEXES,
  CLINICAL_DOCUMENT_TYPES,
  COUNCIL_TYPES,
  ENCOUNTER_PRIORITIES,
  ENCOUNTER_STATUSES,
  RACE_COLORS,
  RECORD_DOMAINS,
  ROOM_TYPES,
} from "@/db/schema/enums";
import type {
  AppointmentStatus,
  AppointmentType,
  BiologicalSex,
  ClinicalDocumentType,
  EncounterPriority,
  EncounterStatus,
  RaceColor,
} from "@/db/schema/enums";
import { stripNonDigits } from "@/lib/validators/br";
import { queueTriageSchema } from "@/components/shared/triage/triage-api";

export const CLINIC_TIMEZONE = "America/Bahia";
export const BAHIA_UTC_OFFSET = "-03:00";

export const patientListItemSchema = z.object({
  id: z.string(),
  cpf: z.string().nullable(),
  cns: z.string().nullable(),
  fullName: z.string(),
  socialName: z.string().nullable(),
  birthDate: z.string(),
  biologicalSex: z.enum(BIOLOGICAL_SEXES),
  motherName: z.string().nullable(),
  phone: z.string(),
  phoneIsWhatsapp: z.boolean(),
  addressCity: z.string().nullable(),
  addressUf: z.string().nullable(),
  isActive: z.boolean(),
});

export type PatientListItemDto = z.infer<typeof patientListItemSchema>;

export const patientsListResponseSchema = z.object({
  data: z.array(patientListItemSchema),
  pagination: z
    .object({
      total: z.number(),
      limit: z.number(),
      offset: z.number(),
    })
    .optional(),
});

export const patientDetailSchema = z.object({
  id: z.string(),
  cpf: z.string().nullable(),
  cns: z.string().nullable(),
  fullName: z.string(),
  socialName: z.string().nullable(),
  birthDate: z.string(),
  biologicalSex: z.enum(BIOLOGICAL_SEXES),
  raceColor: z.enum(RACE_COLORS),
  motherName: z.string().nullable(),
  phone: z.string(),
  phoneIsWhatsapp: z.boolean(),
  email: z.string().nullable(),
  addressCep: z.string().nullable(),
  addressStreet: z.string().nullable(),
  addressNumber: z.string().nullable(),
  addressComplement: z.string().nullable().optional(),
  addressNeighborhood: z.string().nullable(),
  addressCity: z.string().nullable(),
  addressUf: z.string().nullable(),
  guardianName: z.string().nullable(),
  guardianRelationship: z.string().nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactPhone: z.string().nullable(),
  isActive: z.boolean(),
});

export type PatientDetailDto = z.infer<typeof patientDetailSchema>;

export const patientDetailResponseSchema = z.object({
  data: patientDetailSchema,
});

export const releasedDocumentItemSchema = z.object({
  id: z.string(),
  encounterId: z.string(),
  patientId: z.string(),
  documentType: z.enum(CLINICAL_DOCUMENT_TYPES),
  verificationCode: z.string(),
  releasedForReception: z.boolean(),
  issuedAt: z.string(),
  revokedAt: z.string().nullable().optional(),
  title: z.string().optional(),
  professionalName: z.string().optional(),
  payload: z
    .object({
      title: z.string().optional(),
    })
    .optional(),
});

export type ReleasedDocumentItemDto = z.infer<typeof releasedDocumentItemSchema>;

export const releasedDocumentsResponseSchema = z.object({
  data: z.array(releasedDocumentItemSchema),
});

export const catalogSpecialtySchema = z.object({
  id: z.string(),
  code: z.string(),
  namePt: z.string(),
  recordDomain: z.enum(RECORD_DOMAINS),
  defaultDurationMin: z.number(),
});

export const catalogRoomSchema = z.object({
  id: z.string(),
  code: z.string(),
  namePt: z.string(),
  roomType: z.enum(ROOM_TYPES),
});

export const catalogProfessionalSchema = z.object({
  id: z.string(),
  userId: z.string(),
  displayName: z.string(),
  councilType: z.enum(COUNCIL_TYPES),
  councilNumber: z.string(),
  councilUf: z.string(),
  defaultRoomId: z.string().nullable(),
  signatureTitlePt: z.string(),
  specialtyIds: z.array(z.string()),
});

export const clinicCatalogSchema = z.object({
  specialties: z.array(catalogSpecialtySchema),
  rooms: z.array(catalogRoomSchema),
  professionals: z.array(catalogProfessionalSchema),
});

export type ClinicCatalogDto = z.infer<typeof clinicCatalogSchema>;

export const appointmentListItemSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  professionalId: z.string(),
  professionalName: z.string(),
  specialtyId: z.string(),
  specialtyName: z.string(),
  roomId: z.string().nullable(),
  roomName: z.string().nullable(),
  scheduledStart: z.string(),
  scheduledEnd: z.string(),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  isWalkIn: z.boolean(),
  status: z.enum(APPOINTMENT_STATUSES),
  notes: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  version: z.number(),
});

export type AppointmentListItemDto = z.infer<typeof appointmentListItemSchema>;

export const appointmentsListResponseSchema = z.object({
  data: z.array(appointmentListItemSchema),
});

export const encounterQueueItemSchema = z.object({
  id: z.string(),
  appointmentId: z.string().nullable(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  patientAgeLabel: z.string(),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  receptionNote: z.string().nullable(),
  triage: queueTriageSchema,
  professionalId: z.string(),
  professionalName: z.string(),
  specialtyId: z.string(),
  specialtyCode: z.string(),
  specialtyName: z.string(),
  roomId: z.string(),
  roomCode: z.string(),
  roomName: z.string(),
  queueNumber: z.string(),
  priorityLevel: z.enum(ENCOUNTER_PRIORITIES),
  status: z.enum(ENCOUNTER_STATUSES),
  checkedInAt: z.string(),
  calledAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  checkedInBy: z.string(),
  version: z.number(),
});

export type EncounterQueueItemDto = z.infer<typeof encounterQueueItemSchema>;

export const encountersListResponseSchema = z.object({
  data: z.array(encounterQueueItemSchema),
});

export const PRIORITY_LABELS: Readonly<Record<EncounterPriority, string>> = {
  URGENT: "Urgência",
  PRIORITY_LEGAL: "Prioritário (Lei)",
  NORMAL: "Normal",
};

export const PRIORITY_BADGE_STYLES: Readonly<Record<EncounterPriority, string>> = {
  URGENT: "bg-danger-100 text-danger-800 border-danger-300",
  PRIORITY_LEGAL: "bg-warning-100 text-warning-900 border-warning-300",
  NORMAL: "bg-neutral-100 text-neutral-700 border-neutral-200",
};

export const ENCOUNTER_STATUS_LABELS: Readonly<Record<EncounterStatus, string>> = {
  WAITING: "Aguardando",
  CALLED: "Chamado",
  IN_PROGRESS: "Em Atendimento",
  FINISHED: "Finalizado",
  CANCELLED: "Cancelado",
  NO_SHOW: "Faltou",
};

export const APPOINTMENT_TYPE_LABELS: Readonly<Record<AppointmentType, string>> = {
  FIRST_VISIT: "1ª Consulta",
  FOLLOW_UP: "Retorno",
  EXAM: "Exame",
  PROCEDURE: "Procedimento",
  WALK_IN: "Encaixe",
};

export const APPOINTMENT_STATUS_LABELS: Readonly<Record<AppointmentStatus, string>> = {
  SCHEDULED: "Agendado",
  CONFIRMED: "Confirmado",
  CHECKED_IN: "Na Fila",
  CANCELLED: "Cancelado",
  NO_SHOW: "Faltou",
  COMPLETED: "Concluído",
};

export const APPOINTMENT_STATUS_STYLES: Readonly<Record<AppointmentStatus, string>> = {
  SCHEDULED: "bg-info-50 text-info-800 border-info-200",
  CONFIRMED: "bg-primary-50 text-primary-800 border-primary-200",
  CHECKED_IN: "bg-warning-50 text-warning-800 border-warning-200",
  COMPLETED: "bg-success-50 text-success-800 border-success-200",
  CANCELLED: "bg-neutral-100 text-neutral-600 border-neutral-200",
  NO_SHOW: "bg-danger-50 text-danger-700 border-danger-200",
};

export const BIOLOGICAL_SEX_LABELS: Readonly<Record<BiologicalSex, string>> = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Não informado",
};

export const RACE_COLOR_LABELS: Readonly<Record<RaceColor, string>> = {
  BRANCA: "Branca",
  PRETA: "Preta",
  PARDA: "Parda",
  AMARELA: "Amarela",
  INDIGENA: "Indígena",
  UNINFORMED: "Não informada",
};

export const CLINICAL_DOCUMENT_TYPE_LABELS: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "Receituário",
  MEDICAL_CERTIFICATE: "Atestado Médico",
  REFERRAL: "Encaminhamento",
  EXAM_REQUEST: "Solicitação de Exames",
  ULTRASOUND_REPORT: "Laudo de Ultrassonografia",
  PSYCHOLOGY_DECLARATION: "Declaração Psicológica",
  ANAPHYLAXIS_ACTION_PLAN: "Plano de Ação de Anafilaxia",
};

export function getReleasedDocumentTitle(doc: ReleasedDocumentItemDto): string {
  const customTitle = doc.title ?? doc.payload?.title;
  if (customTitle !== undefined && customTitle.trim().length > 0) {
    return customTitle.trim();
  }
  return CLINICAL_DOCUMENT_TYPE_LABELS[doc.documentType];
}

export function getDatePartBahia(isoDateTime: string): string {
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) {
    return getTodayBahiaIso();
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getPatientDisplayName(patient: {
  readonly fullName: string;
  readonly socialName: string | null;
}): string {
  if (patient.socialName !== null && patient.socialName.trim().length > 0) {
    return patient.socialName.trim();
  }
  return patient.fullName;
}

export function getTodayBahiaIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function formatTimeBahia(isoDateTime: string): string {
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: CLINIC_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatIsoDateToBr(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  const [year, month, day] = parts;
  if (year === undefined || month === undefined || day === undefined) {
    return isoDate;
  }
  return `${day}/${month}/${year}`;
}

export function formatPhoneBr(raw: string): string {
  const digits = stripNonDigits(raw);
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return raw;
}

export function calculateElapsedMinutes(isoDateTime: string, nowMs: number): number {
  const startMs = Date.parse(isoDateTime);
  if (Number.isNaN(startMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - startMs) / 60_000));
}

export function formatElapsedMinutesPtBr(minutes: number): string {
  if (minutes < 1) {
    return "agora";
  }
  if (minutes === 1) {
    return "há 1 min";
  }
  if (minutes < 60) {
    return `há ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (remMinutes === 0) {
    return `há ${hours}h`;
  }
  return `há ${hours}h ${remMinutes}m`;
}

const structuredApiErrorSchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.string(),
    field: z.string().optional(),
    details: z
      .array(
        z.object({
          path: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
    issues: z
      .array(
        z.object({
          path: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
  }),
});

const problemDetailsErrorSchema = z.object({
  code: z.string().optional(),
  detail: z.string(),
});

const simpleErrorSchema = z.object({
  error: z.string(),
});

export interface ParsedApiError {
  readonly code: string | undefined;
  readonly field: string | undefined;
  readonly message: string;
  readonly fieldMessages: readonly string[];
}

export function parseApiError(payload: unknown, fallbackMessage: string): ParsedApiError {
  const structured = structuredApiErrorSchema.safeParse(payload);
  if (structured.success) {
    const issueList = structured.data.error.details ?? structured.data.error.issues ?? [];
    return {
      code: structured.data.error.code,
      field: structured.data.error.field,
      message: structured.data.error.message,
      fieldMessages: issueList.map((item) => item.message),
    };
  }

  const problem = problemDetailsErrorSchema.safeParse(payload);
  if (problem.success) {
    return {
      code: problem.data.code,
      field: undefined,
      message: problem.data.detail,
      fieldMessages: [],
    };
  }

  const simple = simpleErrorSchema.safeParse(payload);
  if (simple.success) {
    return {
      code: undefined,
      field: undefined,
      message: simple.data.error,
      fieldMessages: [],
    };
  }

  return {
    code: undefined,
    field: undefined,
    message: fallbackMessage,
    fieldMessages: [],
  };
}
