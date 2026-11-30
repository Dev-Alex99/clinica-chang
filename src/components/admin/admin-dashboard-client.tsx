"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";

const BAHIA_TIMEZONE = "America/Bahia";
const AUDIT_PAGE_SIZE = 25;

const specialtyDtoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  namePt: z.string(),
  recordDomain: z.enum(["MEDICAL", "PSYCHOLOGY"]),
  defaultDurationMin: z.number().int(),
  isActive: z.boolean(),
});

const roomDtoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  namePt: z.string(),
  roomType: z.enum(["GENERAL", "ULTRASOUND", "PSYCHOLOGY", "PROCEDURE"]),
  isActive: z.boolean(),
});

const professionalDtoSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  councilType: z.string(),
  councilNumber: z.string(),
  councilUf: z.string(),
  rqeNumber: z.string().nullable(),
  signatureTitlePt: z.string(),
  defaultRoomId: z.string().uuid().nullable(),
  isActive: z.boolean(),
});

const overviewDtoSchema = z.object({
  specialties: z.array(specialtyDtoSchema),
  rooms: z.array(roomDtoSchema),
  professionals: z.array(professionalDtoSchema),
  todayOperationalCounts: z.object({
    dateBahia: z.string(),
    totalAppointments: z.number().int(),
    waiting: z.number().int(),
    inProgress: z.number().int(),
    finished: z.number().int(),
  }),
});

type AdminOverviewDto = z.infer<typeof overviewDtoSchema>;
type RoomDto = z.infer<typeof roomDtoSchema>;
type SpecialtyDto = z.infer<typeof specialtyDtoSchema>;
type RecordDomain = SpecialtyDto["recordDomain"];

const overviewResponseSchema = z.object({
  data: overviewDtoSchema,
});

const toggleRoomResponseSchema = z.object({
  data: roomDtoSchema,
});

const specialtyMutationResponseSchema = z.object({
  data: specialtyDtoSchema,
});

const auditLogItemDtoSchema = z.object({
  id: z.string().uuid(),
  actorId: z.string().uuid().nullable(),
  actorRole: z.string().nullable(),
  actorName: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().nullable(),
  patientId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});

type AuditLogItemDto = z.infer<typeof auditLogItemDtoSchema>;

const auditLogsResponseSchema = z.object({
  data: z.array(auditLogItemDtoSchema),
  pagination: z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  }),
});

const dailyReportMetricsSchema = z.object({
  finishedCount: z.number().int(),
  inProgressCount: z.number().int(),
  waitingCount: z.number().int(),
  noShowCount: z.number().int(),
  cancelledCount: z.number().int(),
  avgWaitMinutes: z.number().int().nullable(),
  avgConsultationMinutes: z.number().int().nullable(),
});

const professionalDailyOperationalRowSchema = dailyReportMetricsSchema.extend({
  professionalId: z.string(),
  professionalName: z.string(),
});

const dailyOperationalReportSchema = z.object({
  dateBahia: z.string(),
  professionals: z.array(professionalDailyOperationalRowSchema),
  totals: dailyReportMetricsSchema,
});

type DailyOperationalReportDto = z.infer<typeof dailyOperationalReportSchema>;

const dailyReportResponseSchema = z.object({
  data: dailyOperationalReportSchema,
});

const apiErrorSchema = z.object({
  error: z
    .union([
      z.string(),
      z.object({
        code: z.string().optional(),
        message: z.string().optional(),
      }),
    ])
    .optional(),
  message: z.string().optional(),
});

const userRoleSchema = z.enum(["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"]);
type UserRole = z.infer<typeof userRoleSchema>;

const councilTypeSchema = z.enum(["CRM", "CRP"]);
type CouncilType = z.infer<typeof councilTypeSchema>;

const adminUserProfessionalDtoSchema = z.object({
  id: z.string(),
  councilType: councilTypeSchema,
  councilNumber: z.string(),
  councilUf: z.string(),
  rqe: z.string().nullable(),
  signatureTitle: z.string(),
  defaultRoomId: z.string().nullable(),
  specialtyIds: z.array(z.string()),
});

const adminUserDtoSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  roles: z.array(userRoleSchema),
  professional: adminUserProfessionalDtoSchema.nullable(),
});

type AdminUserDto = z.infer<typeof adminUserDtoSchema>;

const adminUsersResponseSchema = z.object({
  users: z.array(adminUserDtoSchema),
});

const adminUserMutationResponseSchema = z.object({
  user: adminUserDtoSchema,
});

const clinicSettingsDtoSchema = z.object({
  id: z.string(),
  clinicName: z.string(),
  address: z.string(),
  city: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  cnpj: z.string().nullable(),
  cnes: z.string().nullable(),
  updatedAt: z.string().nullable(),
  updatedByUserId: z.string().nullable(),
  source: z.enum(["database", "env_default"]),
});

type ClinicSettingsDto = z.infer<typeof clinicSettingsDtoSchema>;

const clinicSettingsResponseSchema = z.object({
  settings: clinicSettingsDtoSchema,
});

const USER_ROLE_OPTIONS: readonly { readonly value: UserRole; readonly label: string }[] = [
  { value: "SECRETARY", label: "Recepção" },
  { value: "DOCTOR", label: "Médico" },
  { value: "PSYCHOLOGIST", label: "Psicólogo" },
  { value: "ADMIN", label: "Admin" },
];

const USER_ROLE_PILL_LABELS: Readonly<Record<UserRole, string>> = {
  SECRETARY: "Recepção",
  DOCTOR: "Médico",
  PSYCHOLOGIST: "Psicólogo",
  ADMIN: "Admin",
};

function getUserRolePillClasses(role: UserRole): string {
  switch (role) {
    case "ADMIN":
      return "bg-[#263547] text-white";
    case "DOCTOR":
      return "bg-sky-50 text-[#263547] ring-1 ring-sky-200";
    case "PSYCHOLOGIST":
      return "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200";
    case "SECRETARY":
      return "bg-[#E6F6F8] text-[#1E7A84] ring-1 ring-[#C3E7EC]";
  }
}

const ROOM_TYPE_LABELS: Readonly<Record<RoomDto["roomType"], string>> = {
  GENERAL: "Consultório Geral",
  ULTRASOUND: "Ultrassonografia",
  PSYCHOLOGY: "Psicologia",
  PROCEDURE: "Procedimentos",
};

const RECORD_DOMAIN_LABELS: Readonly<Record<RecordDomain, string>> = {
  MEDICAL: "Médico (CRM)",
  PSYCHOLOGY: "Psicológico (CRP)",
};

type DeleteTarget =
  | { readonly kind: "room"; readonly room: RoomDto }
  | { readonly kind: "specialty"; readonly specialty: SpecialtyDto }
  | { readonly kind: "user"; readonly user: AdminUserDto };

const ACTION_FILTER_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: "", label: "Todas as atividades" },
  { value: "LOGIN_SUCCESS", label: "Login bem-sucedido" },
  { value: "LOGIN_FAILED", label: "Falha de login" },
  { value: "ACCESS_DENIED", label: "Acesso negado" },
  { value: "PATIENT_CREATED", label: "Paciente cadastrado" },
  { value: "PATIENT_VIEWED", label: "Paciente visualizado" },
  { value: "ENCOUNTER_CHECKED_IN", label: "Check-in realizado" },
  { value: "ENCOUNTER_TRANSITIONED", label: "Status de atendimento alterado" },
  { value: "CLINICAL_RECORD_CREATED", label: "Prontuário médico criado" },
  { value: "CLINICAL_RECORD_SIGNED", label: "Prontuário médico assinado" },
  { value: "PSYCHOLOGY_RECORDS_VIEWED", label: "Prontuário psicológico acessado" },
  { value: "PSYCHOLOGY_RECORD_CREATED", label: "Prontuário psicológico criado" },
  { value: "PSYCHOLOGY_RECORD_SIGNED", label: "Prontuário psicológico assinado" },
  { value: "DOCUMENT_CREATED", label: "Documento PDF emitido" },
  { value: "DOCUMENT_EXPORTED", label: "Documento PDF exportado" },
  { value: "DOCUMENT_REVOKED", label: "Documento anulado" },
  { value: "DOCUMENT_SHARE_CREATED", label: "Link de documento compartilhado" },
  { value: "DOCUMENT_SHARE_DOWNLOADED", label: "Documento compartilhado baixado" },
  { value: "EXAM_ORDER_CREATED", label: "Exame solicitado" },
  { value: "EXAM_ORDER_UPDATED", label: "Resultado de exame registrado" },
  { value: "ONBOARDING_LINK_CREATED", label: "Link de pré-cadastro criado" },
  { value: "ONBOARDING_LINK_COMPLETED", label: "Pré-cadastro concluído" },
  { value: "INTERNAL_REFERRAL_CREATED", label: "Encaminhamento interno criado" },
  { value: "REPORT_EXPORTED", label: "Relatório exportado" },
  { value: "CLINIC_SETTINGS_UPDATED", label: "Dados da clínica atualizados" },
  { value: "PROFESSIONAL_SCHEDULE_UPDATED", label: "Horários atualizados" },
  { value: "TV_DEVICE_PAIRED", label: "TV vinculada" },
  { value: "TV_DEVICE_REVOKED", label: "TV desvinculada" },
  { value: "ROOM_CREATED", label: "Consultório cadastrado" },
  { value: "ROOM_UPDATED", label: "Consultório atualizado" },
  { value: "ROOM_STATUS_UPDATED", label: "Status de consultório alterado" },
  { value: "ROOM_DELETED", label: "Consultório excluído" },
  { value: "SPECIALTY_CREATED", label: "Especialidade cadastrada" },
  { value: "SPECIALTY_UPDATED", label: "Especialidade atualizada" },
  { value: "SPECIALTY_DELETED", label: "Especialidade excluída" },
  { value: "USER_CREATED", label: "Usuário cadastrado" },
  { value: "USER_UPDATED", label: "Usuário atualizado" },
  { value: "USER_PASSWORD_RESET", label: "Senha redefinida" },
  { value: "USER_DELETED", label: "Usuário excluído" },
];

const ACTION_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  ACTION_FILTER_OPTIONS.filter((opt) => opt.value.length > 0).map((opt) => [opt.value, opt.label]),
);

const RESOURCE_TYPE_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: "", label: "Todas as áreas" },
  { value: "auth", label: "Autenticação" },
  { value: "patient", label: "Paciente" },
  { value: "encounter", label: "Atendimento" },
  { value: "clinical_record", label: "Prontuário Médico" },
  { value: "psychology_record", label: "Prontuário Psicológico" },
  { value: "medical_documents", label: "Documentos Médicos" },
  { value: "psychology_documents", label: "Documentos Psicológicos" },
  { value: "clinic_config", label: "Configuração da Clínica" },
  { value: "clinic_settings", label: "Dados da Clínica" },
  { value: "user", label: "Equipe e Usuários" },
];

const RESOURCE_TYPE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  RESOURCE_TYPE_OPTIONS.filter((opt) => opt.value.length > 0).map((opt) => [opt.value, opt.label]),
);

const ROLE_LABELS: Readonly<Record<string, string>> = {
  ADMIN: "Administração",
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
};

function formatDateTimeBahia(isoString: string): string {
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
    second: "2-digit",
  }).format(date);
}

function getTodayBahiaDateString(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BAHIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((part) => part.type === "year")?.value ?? "2026";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function formatDateBahiaLabel(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatMinutesMetric(minutes: number | null): string {
  if (minutes === null) {
    return "—";
  }
  return `${minutes} min`;
}

function getActionBadgeClasses(action: string): string {
  if (
    action.includes("DENIED") ||
    action.includes("FAILED") ||
    action.includes("REVOKED") ||
    action.includes("DELETED")
  ) {
    return "bg-rose-50 text-rose-800 ring-1 ring-rose-200";
  }
  if (
    action.includes("SIGNED") ||
    action.includes("CREATED") ||
    action.includes("COMPLETED") ||
    action.includes("PAIRED")
  ) {
    return "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200";
  }
  if (action.includes("PSYCHOLOGY")) {
    return "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200";
  }
  if (
    action.includes("UPDATED") ||
    action.includes("TRANSITIONED") ||
    action.includes("RESET")
  ) {
    return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  }
  return "bg-[#E6F6F8] text-[#1E7A84] ring-1 ring-[#C3E7EC]";
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (parsed.success) {
    if (typeof parsed.data.error === "string" && parsed.data.error.trim().length > 0) {
      return parsed.data.error;
    }
    if (
      typeof parsed.data.error === "object" &&
      parsed.data.error.message !== undefined &&
      parsed.data.error.message.trim().length > 0
    ) {
      return parsed.data.error.message;
    }
    if (parsed.data.message !== undefined && parsed.data.message.trim().length > 0) {
      return parsed.data.message;
    }
  }
  return fallback;
}

export function AdminDashboardClient() {
  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [reportDate, setReportDate] = useState<string>(() => getTodayBahiaDateString());
  const [dailyReport, setDailyReport] = useState<DailyOperationalReportDto | null>(null);
  const [isLoadingDailyReport, setIsLoadingDailyReport] = useState(true);
  const [dailyReportError, setDailyReportError] = useState<string | null>(null);
  const [togglingRoomId, setTogglingRoomId] = useState<string | null>(null);
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomDescription, setNewRoomDescription] = useState("");
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [createRoomError, setCreateRoomError] = useState<string | null>(null);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [editRoomName, setEditRoomName] = useState("");
  const [editRoomDescription, setEditRoomDescription] = useState("");
  const [isSavingRoomEdit, setIsSavingRoomEdit] = useState(false);
  const [editRoomError, setEditRoomError] = useState<string | null>(null);
  const [roomFeedback, setRoomFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);

  const [isCreateSpecialtyOpen, setIsCreateSpecialtyOpen] = useState(false);
  const [newSpecialtyName, setNewSpecialtyName] = useState("");
  const [newSpecialtyDuration, setNewSpecialtyDuration] = useState("30");
  const [newSpecialtyDomain, setNewSpecialtyDomain] = useState<RecordDomain>("MEDICAL");
  const [isCreatingSpecialty, setIsCreatingSpecialty] = useState(false);
  const [createSpecialtyError, setCreateSpecialtyError] = useState<string | null>(null);
  const [editingSpecialtyId, setEditingSpecialtyId] = useState<string | null>(null);
  const [editSpecialtyName, setEditSpecialtyName] = useState("");
  const [editSpecialtyDuration, setEditSpecialtyDuration] = useState("30");
  const [editSpecialtyDomain, setEditSpecialtyDomain] = useState<RecordDomain>("MEDICAL");
  const [isSavingSpecialtyEdit, setIsSavingSpecialtyEdit] = useState(false);
  const [editSpecialtyError, setEditSpecialtyError] = useState<string | null>(null);
  const [togglingSpecialtyId, setTogglingSpecialtyId] = useState<string | null>(null);
  const [specialtyFeedback, setSpecialtyFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [isDeletingResource, setIsDeletingResource] = useState(false);
  const [isDeactivatingFallback, setIsDeactivatingFallback] = useState(false);
  const [deleteError, setDeleteError] = useState<{
    readonly message: string;
    readonly isInUseConflict: boolean;
  } | null>(null);

  const [auditLogs, setAuditLogs] = useState<readonly AuditLogItemDto[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [resourceTypeFilter, setResourceTypeFilter] = useState("");
  const [isLoadingAudit, setIsLoadingAudit] = useState(true);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [users, setUsers] = useState<readonly AdminUserDto[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [userFeedback, setUserFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);

  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserDto | null>(null);
  const [newUserFullName, setNewUserFullName] = useState("");
  const [newUserIdentifier, setNewUserIdentifier] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRoles, setNewUserRoles] = useState<readonly UserRole[]>(["SECRETARY"]);
  const [newUserCouncilType, setNewUserCouncilType] = useState<CouncilType>("CRM");
  const [newUserCouncilNumber, setNewUserCouncilNumber] = useState("");
  const [newUserCouncilUf, setNewUserCouncilUf] = useState("BA");
  const [newUserRqe, setNewUserRqe] = useState("");
  const [newUserSignatureTitle, setNewUserSignatureTitle] = useState("");
  const [newUserDefaultRoomId, setNewUserDefaultRoomId] = useState("");
  const [newUserSpecialtyIds, setNewUserSpecialtyIds] = useState<readonly string[]>([]);
  const [isSavingUser, setIsSavingUser] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  const [clinicSettings, setClinicSettings] = useState<ClinicSettingsDto | null>(null);
  const [isLoadingClinicSettings, setIsLoadingClinicSettings] = useState(true);
  const [clinicSettingsError, setClinicSettingsError] = useState<string | null>(null);
  const [isClinicSettingsExpanded, setIsClinicSettingsExpanded] = useState(true);
  const [clinicName, setClinicName] = useState("");
  const [clinicCity, setClinicCity] = useState("");
  const [clinicAddress, setClinicAddress] = useState("");
  const [clinicPhone, setClinicPhone] = useState("");
  const [clinicEmail, setClinicEmail] = useState("");
  const [clinicCnpj, setClinicCnpj] = useState("");
  const [clinicCnes, setClinicCnes] = useState("");
  const [isSavingClinicSettings, setIsSavingClinicSettings] = useState(false);
  const [clinicSettingsFeedback, setClinicSettingsFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);

  const [resetPasswordUser, setResetPasswordUser] = useState<AdminUserDto | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [resetPasswordError, setResetPasswordError] = useState<string | null>(null);

  const roomsById = useMemo(() => {
    const map = new Map<string, RoomDto>();
    if (overview !== null) {
      for (const room of overview.rooms) {
        map.set(room.id, room);
      }
    }
    return map;
  }, [overview]);

  const loadOverview = useCallback(async () => {
    setIsLoadingOverview(true);
    setOverviewError(null);
    try {
      const response = await fetch("/api/v1/admin/overview", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          extractApiErrorMessage(json, "Não foi possível carregar o resumo operacional."),
        );
      }
      const parsed = overviewResponseSchema.parse(json);
      setOverview(parsed.data);
    } catch (error: unknown) {
      setOverviewError(
        error instanceof Error ? error.message : "Erro ao carregar o painel operacional.",
      );
    } finally {
      setIsLoadingOverview(false);
    }
  }, []);

  const loadAuditLogs = useCallback(
    async (offset: number, action: string, resourceType: string) => {
      setIsLoadingAudit(true);
      setAuditError(null);
      try {
        const searchParams = new URLSearchParams();
        searchParams.set("limit", String(AUDIT_PAGE_SIZE));
        searchParams.set("offset", String(offset));
        if (action.trim().length > 0) {
          searchParams.set("action", action.trim());
        }
        if (resourceType.trim().length > 0) {
          searchParams.set("resourceType", resourceType.trim());
        }

        const response = await fetch(`/api/v1/admin/audit-logs?${searchParams.toString()}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        const json: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            extractApiErrorMessage(json, "Não foi possível consultar o registro de atividades."),
          );
        }
        const parsed = auditLogsResponseSchema.parse(json);
        setAuditLogs(parsed.data);
        setAuditTotal(parsed.pagination.total);
      } catch (error: unknown) {
        setAuditError(
          error instanceof Error ? error.message : "Erro ao carregar o registro de atividades.",
        );
      } finally {
        setIsLoadingAudit(false);
      }
    },
    [],
  );

  const loadUsers = useCallback(async () => {
    setIsLoadingUsers(true);
    setUsersError(null);
    try {
      const response = await fetch("/api/v1/admin/users", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          extractApiErrorMessage(json, "Não foi possível carregar a lista de usuários."),
        );
      }
      const parsed = adminUsersResponseSchema.parse(json);
      setUsers(parsed.users);
    } catch (error: unknown) {
      setUsersError(
        error instanceof Error ? error.message : "Erro ao carregar a equipe e usuários.",
      );
    } finally {
      setIsLoadingUsers(false);
    }
  }, []);

  const loadDailyReport = useCallback(async (date: string, signal?: AbortSignal) => {
    setIsLoadingDailyReport(true);
    setDailyReportError(null);
    try {
      const query = date.trim().length > 0 ? `?date=${encodeURIComponent(date.trim())}` : "";
      const response = await fetch(`/api/v1/admin/reports/daily${query}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: signal ?? null,
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          extractApiErrorMessage(json, "Não foi possível carregar o resumo operacional do dia."),
        );
      }
      const parsed = dailyReportResponseSchema.parse(json);
      setDailyReport(parsed.data);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setDailyReportError(
        error instanceof Error
          ? error.message
          : "Erro ao carregar o resumo operacional do dia.",
      );
    } finally {
      if (signal?.aborted !== true) {
        setIsLoadingDailyReport(false);
      }
    }
  }, []);

  const loadClinicSettings = useCallback(async () => {
    setIsLoadingClinicSettings(true);
    setClinicSettingsError(null);
    try {
      const response = await fetch("/api/v1/admin/settings", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          extractApiErrorMessage(json, "Não foi possível carregar os dados da clínica."),
        );
      }
      const parsed = clinicSettingsResponseSchema.parse(json);
      setClinicSettings(parsed.settings);
      setClinicName(parsed.settings.clinicName);
      setClinicCity(parsed.settings.city);
      setClinicAddress(parsed.settings.address);
      setClinicPhone(parsed.settings.phone ?? "");
      setClinicEmail(parsed.settings.email ?? "");
      setClinicCnpj(parsed.settings.cnpj ?? "");
      setClinicCnes(parsed.settings.cnes ?? "");
    } catch (error: unknown) {
      setClinicSettingsError(
        error instanceof Error ? error.message : "Erro ao carregar os dados da clínica.",
      );
    } finally {
      setIsLoadingClinicSettings(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadClinicSettings();
  }, [loadClinicSettings]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDailyReport(reportDate, controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDailyReport, reportDate]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
  }, [loadAuditLogs, auditOffset, actionFilter, resourceTypeFilter]);

  useEffect(() => {
    if (!isUserModalOpen && resetPasswordUser === null && deleteTarget === null) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") {
        return;
      }
      if (deleteTarget !== null && !isDeletingResource && !isDeactivatingFallback) {
        setDeleteTarget(null);
        setDeleteError(null);
        return;
      }
      if (resetPasswordUser !== null && !isResettingPassword) {
        setResetPasswordUser(null);
        setResetPasswordValue("");
        setResetPasswordError(null);
        return;
      }
      if (isUserModalOpen && !isSavingUser) {
        setIsUserModalOpen(false);
        setEditingUser(null);
        setUserFormError(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    isUserModalOpen,
    isSavingUser,
    resetPasswordUser,
    isResettingPassword,
    deleteTarget,
    isDeletingResource,
    isDeactivatingFallback,
  ]);

  async function handleToggleRoom(room: RoomDto): Promise<void> {
    if (togglingRoomId !== null) {
      return;
    }

    setTogglingRoomId(room.id);
    setRoomFeedback(null);

    try {
      const response = await fetch("/api/v1/admin/overview", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: room.id,
          isActive: !room.isActive,
        }),
      });
      const json: unknown = await response.json();

      if (!response.ok) {
        setRoomFeedback({
          kind: "error",
          message: extractApiErrorMessage(json, "Não foi possível alterar o status da sala."),
        });
        return;
      }

      const parsed = toggleRoomResponseSchema.parse(json);
      setOverview((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              rooms: prev.rooms.map((item) =>
                item.id === parsed.data.id ? parsed.data : item,
              ),
            },
      );
      setRoomFeedback({
        kind: "success",
        message: `Consultório ${parsed.data.code} (${parsed.data.namePt}) marcado como ${
          parsed.data.isActive ? "Ativo" : "Inativo"
        }.`,
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setRoomFeedback({
        kind: "error",
        message: "Erro de comunicação ao atualizar o consultório.",
      });
    } finally {
      setTogglingRoomId(null);
    }
  }

  async function handleCreateRoom(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isCreatingRoom) {
      return;
    }

    const trimmedName = newRoomName.trim();
    const trimmedDescription = newRoomDescription.trim();
    if (trimmedName.length < 2) {
      setCreateRoomError("Informe o nome do consultório (mínimo de 2 caracteres).");
      return;
    }

    setIsCreatingRoom(true);
    setCreateRoomError(null);
    setRoomFeedback(null);

    try {
      const response = await fetch("/api/v1/admin/overview", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          description: trimmedDescription.length > 0 ? trimmedDescription : undefined,
        }),
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setCreateRoomError(
          extractApiErrorMessage(
            json,
            "Já existe um consultório cadastrado com este nome ou código.",
          ),
        );
        return;
      }

      if (!response.ok) {
        setCreateRoomError(
          extractApiErrorMessage(json, "Não foi possível cadastrar o novo consultório."),
        );
        return;
      }

      const parsed = toggleRoomResponseSchema.parse(json);
      setNewRoomName("");
      setNewRoomDescription("");
      setIsCreateRoomOpen(false);
      setRoomFeedback({
        kind: "success",
        message: `Consultório ${parsed.data.code} (${parsed.data.namePt}) cadastrado com sucesso.`,
      });
      await Promise.all([
        loadOverview(),
        loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter),
      ]);
    } catch {
      setCreateRoomError("Erro de comunicação ao cadastrar o consultório.");
    } finally {
      setIsCreatingRoom(false);
    }
  }

  function openEditRoom(room: RoomDto): void {
    setEditingRoomId(room.id);
    setEditRoomName(room.namePt);
    setEditRoomDescription("");
    setEditRoomError(null);
    setRoomFeedback(null);
  }

  function cancelEditRoom(): void {
    setEditingRoomId(null);
    setEditRoomName("");
    setEditRoomDescription("");
    setEditRoomError(null);
  }

  async function handleSaveRoomEdit(event: FormEvent<HTMLFormElement>, room: RoomDto): Promise<void> {
    event.preventDefault();
    if (isSavingRoomEdit) {
      return;
    }

    const trimmedName = editRoomName.trim();
    const trimmedDescription = editRoomDescription.trim();
    if (trimmedName.length < 2) {
      setEditRoomError("Informe o nome do consultório (mínimo de 2 caracteres).");
      return;
    }

    setIsSavingRoomEdit(true);
    setEditRoomError(null);
    setRoomFeedback(null);

    try {
      const response = await fetch(`/api/v1/admin/rooms/${encodeURIComponent(room.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          description: trimmedDescription.length > 0 ? trimmedDescription : undefined,
        }),
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setEditRoomError(
          extractApiErrorMessage(
            json,
            "Já existe um consultório cadastrado com este nome ou código.",
          ),
        );
        return;
      }

      if (!response.ok) {
        setEditRoomError(
          extractApiErrorMessage(json, "Não foi possível atualizar o consultório."),
        );
        return;
      }

      const parsed = toggleRoomResponseSchema.parse(json);
      setOverview((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              rooms: prev.rooms.map((item) =>
                item.id === parsed.data.id ? parsed.data : item,
              ),
            },
      );
      cancelEditRoom();
      setRoomFeedback({
        kind: "success",
        message: `Consultório ${parsed.data.code} (${parsed.data.namePt}) atualizado com sucesso.`,
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setEditRoomError("Erro de comunicação ao atualizar o consultório.");
    } finally {
      setIsSavingRoomEdit(false);
    }
  }

  async function handleCreateSpecialty(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isCreatingSpecialty) {
      return;
    }

    const trimmedName = newSpecialtyName.trim();
    const durationNum = Number.parseInt(newSpecialtyDuration, 10);

    if (trimmedName.length < 2) {
      setCreateSpecialtyError("Informe o nome da especialidade (mínimo de 2 caracteres).");
      return;
    }
    if (!Number.isInteger(durationNum) || durationNum < 5 || durationNum > 240) {
      setCreateSpecialtyError("A duração padrão deve estar entre 5 e 240 minutos.");
      return;
    }

    setIsCreatingSpecialty(true);
    setCreateSpecialtyError(null);
    setSpecialtyFeedback(null);

    try {
      const response = await fetch("/api/v1/admin/specialties", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          defaultDurationMinutes: durationNum,
          recordDomain: newSpecialtyDomain,
          requiresCouncilType: newSpecialtyDomain === "PSYCHOLOGY" ? "CRP" : "CRM",
        }),
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setCreateSpecialtyError(
          extractApiErrorMessage(
            json,
            "Já existe uma especialidade cadastrada com este nome ou código.",
          ),
        );
        return;
      }

      if (!response.ok) {
        setCreateSpecialtyError(
          extractApiErrorMessage(json, "Não foi possível cadastrar a especialidade."),
        );
        return;
      }

      const parsed = specialtyMutationResponseSchema.parse(json);
      setNewSpecialtyName("");
      setNewSpecialtyDuration("30");
      setNewSpecialtyDomain("MEDICAL");
      setIsCreateSpecialtyOpen(false);
      setSpecialtyFeedback({
        kind: "success",
        message: `Especialidade ${parsed.data.namePt} cadastrada com sucesso.`,
      });
      await Promise.all([
        loadOverview(),
        loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter),
      ]);
    } catch {
      setCreateSpecialtyError("Erro de comunicação ao cadastrar a especialidade.");
    } finally {
      setIsCreatingSpecialty(false);
    }
  }

  function openEditSpecialty(spec: SpecialtyDto): void {
    setEditingSpecialtyId(spec.id);
    setEditSpecialtyName(spec.namePt);
    setEditSpecialtyDuration(String(spec.defaultDurationMin));
    setEditSpecialtyDomain(spec.recordDomain);
    setEditSpecialtyError(null);
    setSpecialtyFeedback(null);
  }

  function cancelEditSpecialty(): void {
    setEditingSpecialtyId(null);
    setEditSpecialtyName("");
    setEditSpecialtyDuration("30");
    setEditSpecialtyDomain("MEDICAL");
    setEditSpecialtyError(null);
  }

  async function handleSaveSpecialtyEdit(
    event: FormEvent<HTMLFormElement>,
    spec: SpecialtyDto,
  ): Promise<void> {
    event.preventDefault();
    if (isSavingSpecialtyEdit) {
      return;
    }

    const trimmedName = editSpecialtyName.trim();
    const durationNum = Number.parseInt(editSpecialtyDuration, 10);

    if (trimmedName.length < 2) {
      setEditSpecialtyError("Informe o nome da especialidade (mínimo de 2 caracteres).");
      return;
    }
    if (!Number.isInteger(durationNum) || durationNum < 5 || durationNum > 240) {
      setEditSpecialtyError("A duração padrão deve estar entre 5 e 240 minutos.");
      return;
    }

    setIsSavingSpecialtyEdit(true);
    setEditSpecialtyError(null);
    setSpecialtyFeedback(null);

    try {
      const response = await fetch(`/api/v1/admin/specialties/${encodeURIComponent(spec.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          defaultDurationMinutes: durationNum,
          recordDomain: editSpecialtyDomain,
        }),
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setEditSpecialtyError(
          extractApiErrorMessage(
            json,
            "Já existe uma especialidade cadastrada com este nome ou código.",
          ),
        );
        return;
      }

      if (!response.ok) {
        setEditSpecialtyError(
          extractApiErrorMessage(json, "Não foi possível atualizar a especialidade."),
        );
        return;
      }

      const parsed = specialtyMutationResponseSchema.parse(json);
      setOverview((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              specialties: prev.specialties.map((item) =>
                item.id === parsed.data.id ? parsed.data : item,
              ),
            },
      );
      cancelEditSpecialty();
      setSpecialtyFeedback({
        kind: "success",
        message: `Especialidade ${parsed.data.namePt} atualizada com sucesso.`,
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setEditSpecialtyError("Erro de comunicação ao atualizar a especialidade.");
    } finally {
      setIsSavingSpecialtyEdit(false);
    }
  }

  async function handleToggleSpecialtyActive(spec: SpecialtyDto): Promise<void> {
    if (togglingSpecialtyId !== null) {
      return;
    }

    setTogglingSpecialtyId(spec.id);
    setSpecialtyFeedback(null);

    try {
      const response = await fetch(`/api/v1/admin/specialties/${encodeURIComponent(spec.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !spec.isActive }),
      });
      const json: unknown = await response.json();

      if (!response.ok) {
        setSpecialtyFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            json,
            "Não foi possível alterar o status da especialidade.",
          ),
        });
        return;
      }

      const parsed = specialtyMutationResponseSchema.parse(json);
      setOverview((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              specialties: prev.specialties.map((item) =>
                item.id === parsed.data.id ? parsed.data : item,
              ),
            },
      );
      setSpecialtyFeedback({
        kind: "success",
        message: `Especialidade ${parsed.data.namePt} marcada como ${
          parsed.data.isActive ? "Ativa" : "Inativa"
        }.`,
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setSpecialtyFeedback({
        kind: "error",
        message: "Erro de comunicação ao atualizar a especialidade.",
      });
    } finally {
      setTogglingSpecialtyId(null);
    }
  }

  function openDeleteDialog(target: DeleteTarget): void {
    setDeleteTarget(target);
    setDeleteError(null);
  }

  function closeDeleteDialog(): void {
    if (isDeletingResource || isDeactivatingFallback) {
      return;
    }
    setDeleteTarget(null);
    setDeleteError(null);
  }

  async function handleConfirmDelete(): Promise<void> {
    if (deleteTarget === null || isDeletingResource || isDeactivatingFallback) {
      return;
    }

    setIsDeletingResource(true);
    setDeleteError(null);

    try {
      let url: string;
      let fallbackMessage: string;
      let conflictFallbackMessage: string;

      if (deleteTarget.kind === "room") {
        url = `/api/v1/admin/rooms/${encodeURIComponent(deleteTarget.room.id)}`;
        fallbackMessage = "Não foi possível excluir o consultório.";
        conflictFallbackMessage =
          "Este consultório já possui agendamentos, atendimentos ou profissionais vinculados e não pode ser excluído permanentemente. Utilize 'Inativar' para desabilitá-lo.";
      } else if (deleteTarget.kind === "specialty") {
        url = `/api/v1/admin/specialties/${encodeURIComponent(deleteTarget.specialty.id)}`;
        fallbackMessage = "Não foi possível excluir a especialidade.";
        conflictFallbackMessage =
          "Esta especialidade já possui agendamentos, atendimentos, prontuários ou profissionais vinculados e não pode ser excluída permanentemente. Utilize 'Inativar' para desabilitá-la.";
      } else {
        url = `/api/v1/admin/users/${encodeURIComponent(deleteTarget.user.id)}`;
        fallbackMessage = "Não foi possível excluir o usuário.";
        conflictFallbackMessage =
          "Este usuário possui histórico clínico ou operacional vinculado e não pode ser excluído permanentemente. Desative a conta para revogar o acesso.";
      }

      const response = await fetch(url, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setDeleteError({
          message: extractApiErrorMessage(json, conflictFallbackMessage),
          isInUseConflict: true,
        });
        return;
      }

      if (!response.ok) {
        setDeleteError({
          message: extractApiErrorMessage(json, fallbackMessage),
          isInUseConflict: false,
        });
        return;
      }

      if (deleteTarget.kind === "room") {
        const deletedRoom = deleteTarget.room;
        if (editingRoomId === deletedRoom.id) {
          cancelEditRoom();
        }
        setOverview((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                rooms: prev.rooms.filter((item) => item.id !== deletedRoom.id),
              },
        );
        setRoomFeedback({
          kind: "success",
          message: `Consultório ${deletedRoom.code} (${deletedRoom.namePt}) excluído permanentemente.`,
        });
      } else if (deleteTarget.kind === "specialty") {
        const deletedSpecialty = deleteTarget.specialty;
        if (editingSpecialtyId === deletedSpecialty.id) {
          cancelEditSpecialty();
        }
        setOverview((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                specialties: prev.specialties.filter((item) => item.id !== deletedSpecialty.id),
              },
        );
        setSpecialtyFeedback({
          kind: "success",
          message: `Especialidade ${deletedSpecialty.namePt} excluída permanentemente.`,
        });
      } else {
        const deletedUser = deleteTarget.user;
        setUsers((prev) => prev.filter((item) => item.id !== deletedUser.id));
        setUserFeedback({
          kind: "success",
          message: `Usuário ${deletedUser.fullName} excluído permanentemente.`,
        });
      }

      setDeleteTarget(null);
      setDeleteError(null);
      await Promise.all([
        loadOverview(),
        deleteTarget.kind === "user" ? loadUsers() : Promise.resolve(),
        loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter),
      ]);
    } catch {
      setDeleteError({
        message: "Erro de comunicação ao tentar excluir o registro.",
        isInUseConflict: false,
      });
    } finally {
      setIsDeletingResource(false);
    }
  }

  async function handleFallbackDeactivate(): Promise<void> {
    if (deleteTarget === null || isDeactivatingFallback || isDeletingResource) {
      return;
    }

    setIsDeactivatingFallback(true);

    try {
      if (deleteTarget.kind === "room") {
        const targetRoom = deleteTarget.room;
        const response = await fetch(`/api/v1/admin/rooms/${encodeURIComponent(targetRoom.id)}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: false }),
        });
        const json: unknown = await response.json();
        if (!response.ok) {
          setDeleteError({
            message: extractApiErrorMessage(json, "Não foi possível inativar o consultório."),
            isInUseConflict: false,
          });
          return;
        }
        const parsed = toggleRoomResponseSchema.parse(json);
        setOverview((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                rooms: prev.rooms.map((item) =>
                  item.id === parsed.data.id ? parsed.data : item,
                ),
              },
        );
        setRoomFeedback({
          kind: "success",
          message: `Consultório ${parsed.data.code} (${parsed.data.namePt}) inativado com sucesso.`,
        });
      } else if (deleteTarget.kind === "specialty") {
        const targetSpec = deleteTarget.specialty;
        const response = await fetch(
          `/api/v1/admin/specialties/${encodeURIComponent(targetSpec.id)}`,
          {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isActive: false }),
          },
        );
        const json: unknown = await response.json();
        if (!response.ok) {
          setDeleteError({
            message: extractApiErrorMessage(json, "Não foi possível inativar a especialidade."),
            isInUseConflict: false,
          });
          return;
        }
        const parsed = specialtyMutationResponseSchema.parse(json);
        setOverview((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                specialties: prev.specialties.map((item) =>
                  item.id === parsed.data.id ? parsed.data : item,
                ),
              },
        );
        setSpecialtyFeedback({
          kind: "success",
          message: `Especialidade ${parsed.data.namePt} inativada com sucesso.`,
        });
      } else {
        const targetUser = deleteTarget.user;
        const response = await fetch(`/api/v1/admin/users/${encodeURIComponent(targetUser.id)}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: false }),
        });
        const json: unknown = await response.json();
        if (!response.ok) {
          setDeleteError({
            message: extractApiErrorMessage(json, "Não foi possível desativar o usuário."),
            isInUseConflict: false,
          });
          return;
        }
        const parsed = adminUserMutationResponseSchema.parse(json);
        setUsers((prev) =>
          prev.map((item) => (item.id === parsed.user.id ? parsed.user : item)),
        );
        setUserFeedback({
          kind: "success",
          message: `Usuário ${parsed.user.fullName} desativado com sucesso.`,
        });
        await loadOverview();
      }

      setDeleteTarget(null);
      setDeleteError(null);
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setDeleteError({
        message: "Erro de comunicação ao alterar o status do registro.",
        isInUseConflict: false,
      });
    } finally {
      setIsDeactivatingFallback(false);
    }
  }

  const isClinicalRoleSelected =
    newUserRoles.includes("DOCTOR") || newUserRoles.includes("PSYCHOLOGIST");

  function resetUserForm(): void {
    setEditingUser(null);
    setNewUserFullName("");
    setNewUserIdentifier("");
    setNewUserPassword("");
    setNewUserRoles(["SECRETARY"]);
    setNewUserCouncilType("CRM");
    setNewUserCouncilNumber("");
    setNewUserCouncilUf("BA");
    setNewUserRqe("");
    setNewUserSignatureTitle("");
    setNewUserDefaultRoomId("");
    setNewUserSpecialtyIds([]);
    setUserFormError(null);
  }

  function openCreateUserModal(): void {
    resetUserForm();
    setIsUserModalOpen(true);
  }

  function openEditUserModal(user: AdminUserDto): void {
    setEditingUser(user);
    setNewUserFullName(user.fullName);
    setNewUserIdentifier(user.email);
    setNewUserPassword("");
    setNewUserRoles([...user.roles]);
    if (user.professional !== null) {
      setNewUserCouncilType(user.professional.councilType);
      setNewUserCouncilNumber(user.professional.councilNumber);
      setNewUserCouncilUf(user.professional.councilUf);
      setNewUserRqe(user.professional.rqe ?? "");
      setNewUserSignatureTitle(user.professional.signatureTitle);
      setNewUserDefaultRoomId(user.professional.defaultRoomId ?? "");
      setNewUserSpecialtyIds([...user.professional.specialtyIds]);
    } else {
      setNewUserCouncilType(
        user.roles.includes("PSYCHOLOGIST") && !user.roles.includes("DOCTOR") ? "CRP" : "CRM",
      );
      setNewUserCouncilNumber("");
      setNewUserCouncilUf("BA");
      setNewUserRqe("");
      setNewUserSignatureTitle("");
      setNewUserDefaultRoomId("");
      setNewUserSpecialtyIds([]);
    }
    setUserFormError(null);
    setIsUserModalOpen(true);
  }

  function closeUserModal(): void {
    setIsUserModalOpen(false);
    setEditingUser(null);
    setUserFormError(null);
  }

  function handleToggleRole(role: UserRole): void {
    setNewUserRoles((prev) => {
      const next = prev.includes(role) ? prev.filter((item) => item !== role) : [...prev, role];
      if (next.includes("PSYCHOLOGIST") && !next.includes("DOCTOR")) {
        setNewUserCouncilType("CRP");
      } else if (next.includes("DOCTOR") && !next.includes("PSYCHOLOGIST")) {
        setNewUserCouncilType("CRM");
      }
      return next;
    });
  }

  function handleToggleSpecialty(specialtyId: string): void {
    setNewUserSpecialtyIds((prev) =>
      prev.includes(specialtyId)
        ? prev.filter((item) => item !== specialtyId)
        : [...prev, specialtyId],
    );
  }

  async function handleSubmitUser(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSavingUser) {
      return;
    }

    const isEditMode = editingUser !== null;
    const trimmedFullName = newUserFullName.trim();
    const trimmedIdentifier = newUserIdentifier.trim();
    const trimmedCouncilNumber = newUserCouncilNumber.trim();
    const trimmedCouncilUf = newUserCouncilUf.trim().toUpperCase();
    const trimmedRqe = newUserRqe.trim();
    const trimmedSignatureTitle = newUserSignatureTitle.trim();

    if (trimmedFullName.length < 2) {
      setUserFormError("Informe o nome completo do usuário.");
      return;
    }
    if (!isEditMode) {
      if (trimmedIdentifier.length < 2) {
        setUserFormError("Informe o usuário ou e-mail de acesso.");
        return;
      }
      if (newUserPassword.length < 6) {
        setUserFormError("A senha inicial deve ter no mínimo 6 caracteres.");
        return;
      }
    }
    if (newUserRoles.length === 0) {
      setUserFormError("Selecione ao menos um perfil de acesso.");
      return;
    }
    if (isClinicalRoleSelected) {
      if (trimmedCouncilNumber.length === 0) {
        setUserFormError("Informe o número do conselho profissional (CRM/CRP).");
        return;
      }
      if (trimmedCouncilUf.length !== 2) {
        setUserFormError("Informe a sigla da UF do conselho com 2 letras (ex.: BA).");
        return;
      }
    }

    setIsSavingUser(true);
    setUserFormError(null);
    setUserFeedback(null);

    try {
      let response: Response;
      if (isEditMode) {
        const updatePayload: {
          fullName: string;
          roles: readonly UserRole[];
          councilType?: CouncilType;
          councilNumber?: string;
          councilUf?: string;
          rqe?: string | null;
          signatureTitle?: string;
          defaultRoomId?: string | null;
          specialtyIds?: readonly string[];
        } = {
          fullName: trimmedFullName,
          roles: newUserRoles,
        };

        if (isClinicalRoleSelected) {
          updatePayload.councilType = newUserCouncilType;
          updatePayload.councilNumber = trimmedCouncilNumber;
          updatePayload.councilUf = trimmedCouncilUf;
          updatePayload.rqe = trimmedRqe.length > 0 ? trimmedRqe : null;
          updatePayload.signatureTitle = trimmedSignatureTitle;
          updatePayload.defaultRoomId =
            newUserDefaultRoomId.length > 0 ? newUserDefaultRoomId : null;
          updatePayload.specialtyIds = newUserSpecialtyIds;
        }

        response = await fetch(`/api/v1/admin/users/${encodeURIComponent(editingUser.id)}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(updatePayload),
        });
      } else {
        const createPayload: {
          identifier: string;
          fullName: string;
          password: string;
          roles: readonly UserRole[];
          councilType?: CouncilType;
          councilNumber?: string;
          councilUf?: string;
          rqe?: string;
          signatureTitle?: string;
          defaultRoomId?: string | null;
          specialtyIds?: readonly string[];
        } = {
          identifier: trimmedIdentifier,
          fullName: trimmedFullName,
          password: newUserPassword,
          roles: newUserRoles,
        };

        if (isClinicalRoleSelected) {
          createPayload.councilType = newUserCouncilType;
          createPayload.councilNumber = trimmedCouncilNumber;
          createPayload.councilUf = trimmedCouncilUf;
          if (trimmedRqe.length > 0) {
            createPayload.rqe = trimmedRqe;
          }
          if (trimmedSignatureTitle.length > 0) {
            createPayload.signatureTitle = trimmedSignatureTitle;
          }
          createPayload.defaultRoomId =
            newUserDefaultRoomId.length > 0 ? newUserDefaultRoomId : null;
          createPayload.specialtyIds = newUserSpecialtyIds;
        }

        response = await fetch("/api/v1/admin/users", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(createPayload),
        });
      }

      const json: unknown = await response.json();

      if (response.status === 409) {
        setUserFormError(
          extractApiErrorMessage(
            json,
            isEditMode
              ? "Já existe um profissional cadastrado com este número de conselho."
              : "Já existe um usuário cadastrado com este login ou e-mail.",
          ),
        );
        return;
      }
      if (response.status === 422 || response.status === 400) {
        setUserFormError(
          extractApiErrorMessage(json, "Verifique os dados informados e tente novamente."),
        );
        return;
      }
      if (!response.ok) {
        setUserFormError(
          extractApiErrorMessage(
            json,
            isEditMode
              ? "Não foi possível atualizar os dados do usuário."
              : "Não foi possível cadastrar o novo usuário.",
          ),
        );
        return;
      }

      const parsed = adminUserMutationResponseSchema.parse(json);
      resetUserForm();
      setIsUserModalOpen(false);
      setUserFeedback({
        kind: "success",
        message: isEditMode
          ? `Dados de ${parsed.user.fullName} atualizados com sucesso.`
          : `Usuário ${parsed.user.fullName} (${parsed.user.email}) cadastrado com sucesso.`,
      });
      await Promise.all([
        loadUsers(),
        loadOverview(),
        loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter),
      ]);
    } catch {
      setUserFormError(
        isEditMode
          ? "Erro de comunicação ao atualizar o usuário."
          : "Erro de comunicação ao cadastrar o usuário.",
      );
    } finally {
      setIsSavingUser(false);
    }
  }

  async function handleSaveClinicSettings(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSavingClinicSettings) {
      return;
    }

    const trimmedName = clinicName.trim();
    const trimmedCity = clinicCity.trim();
    const trimmedAddress = clinicAddress.trim();
    const trimmedPhone = clinicPhone.trim();
    const trimmedEmail = clinicEmail.trim();
    const trimmedCnpj = clinicCnpj.trim();
    const trimmedCnes = clinicCnes.trim();

    if (trimmedName.length < 2) {
      setClinicSettingsFeedback({
        kind: "error",
        message: "Informe o nome da clínica (mínimo de 2 caracteres).",
      });
      return;
    }
    if (trimmedCity.length < 2) {
      setClinicSettingsFeedback({
        kind: "error",
        message: "Informe a cidade/UF da clínica.",
      });
      return;
    }
    if (trimmedAddress.length < 5) {
      setClinicSettingsFeedback({
        kind: "error",
        message: "Informe o endereço completo da clínica.",
      });
      return;
    }

    setIsSavingClinicSettings(true);
    setClinicSettingsFeedback(null);

    try {
      const response = await fetch("/api/v1/admin/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicName: trimmedName,
          city: trimmedCity,
          address: trimmedAddress,
          phone: trimmedPhone.length > 0 ? trimmedPhone : null,
          email: trimmedEmail.length > 0 ? trimmedEmail : null,
          cnpj: trimmedCnpj.length > 0 ? trimmedCnpj : null,
          cnes: trimmedCnes.length > 0 ? trimmedCnes : null,
        }),
      });
      const json: unknown = await response.json();

      if (!response.ok) {
        setClinicSettingsFeedback({
          kind: "error",
          message: extractApiErrorMessage(json, "Não foi possível salvar os dados da clínica."),
        });
        return;
      }

      const parsed = clinicSettingsResponseSchema.parse(json);
      setClinicSettings(parsed.settings);
      setClinicName(parsed.settings.clinicName);
      setClinicCity(parsed.settings.city);
      setClinicAddress(parsed.settings.address);
      setClinicPhone(parsed.settings.phone ?? "");
      setClinicEmail(parsed.settings.email ?? "");
      setClinicCnpj(parsed.settings.cnpj ?? "");
      setClinicCnes(parsed.settings.cnes ?? "");
      setClinicSettingsFeedback({
        kind: "success",
        message: "Dados atualizados — todos os novos PDFs já usarão estas informações.",
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setClinicSettingsFeedback({
        kind: "error",
        message: "Erro de comunicação ao salvar os dados da clínica.",
      });
    } finally {
      setIsSavingClinicSettings(false);
    }
  }

  async function handleToggleUserActive(user: AdminUserDto): Promise<void> {
    if (togglingUserId !== null) {
      return;
    }

    setTogglingUserId(user.id);
    setUserFeedback(null);

    try {
      const response = await fetch(`/api/v1/admin/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      const json: unknown = await response.json();

      if (!response.ok) {
        setUserFeedback({
          kind: "error",
          message: extractApiErrorMessage(json, "Não foi possível alterar o status do usuário."),
        });
        return;
      }

      const parsed = adminUserMutationResponseSchema.parse(json);
      setUsers((prev) =>
        prev.map((item) => (item.id === parsed.user.id ? parsed.user : item)),
      );
      setUserFeedback({
        kind: "success",
        message: `Usuário ${parsed.user.fullName} marcado como ${
          parsed.user.isActive ? "Ativo" : "Inativo"
        }.`,
      });
      await Promise.all([
        loadOverview(),
        loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter),
      ]);
    } catch {
      setUserFeedback({
        kind: "error",
        message: "Erro de comunicação ao atualizar o status do usuário.",
      });
    } finally {
      setTogglingUserId(null);
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (resetPasswordUser === null || isResettingPassword) {
      return;
    }

    if (resetPasswordValue.length < 6) {
      setResetPasswordError("A nova senha deve ter no mínimo 6 caracteres.");
      return;
    }

    setIsResettingPassword(true);
    setResetPasswordError(null);
    setUserFeedback(null);

    try {
      const response = await fetch(
        `/api/v1/admin/users/${encodeURIComponent(resetPasswordUser.id)}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newPassword: resetPasswordValue }),
        },
      );
      const json: unknown = await response.json();

      if (!response.ok) {
        setResetPasswordError(
          extractApiErrorMessage(json, "Não foi possível redefinir a senha do usuário."),
        );
        return;
      }

      const parsed = adminUserMutationResponseSchema.parse(json);
      setResetPasswordUser(null);
      setResetPasswordValue("");
      setResetPasswordError(null);
      setUserFeedback({
        kind: "success",
        message: `Senha de ${parsed.user.fullName} redefinida com sucesso.`,
      });
      void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
    } catch {
      setResetPasswordError("Erro de comunicação ao redefinir a senha.");
    } finally {
      setIsResettingPassword(false);
    }
  }

  const counts = overview?.todayOperationalCounts;
  const hasPreviousPage = auditOffset > 0;
  const hasNextPage = auditOffset + AUDIT_PAGE_SIZE < auditTotal;

  return (
    <div className="space-y-4">
      {/* Compact Top Bar */}
      <section className="overflow-hidden rounded-2xl border border-[var(--brand-aqua-border)] bg-white shadow-xs">
        <div className="h-1 w-full bg-[#263547]" />
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-[#263547]">Administração</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 py-0.5 text-xs font-semibold text-[#1E7A84]">
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              Sem acesso ao conteúdo clínico
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {counts !== undefined && (
              <span className="text-xs font-medium tabular-nums text-slate-600">
                Referência Bahia: {formatDateBahiaLabel(counts.dateBahia)}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                void loadOverview();
                void loadClinicSettings();
                void loadDailyReport(reportDate);
                void loadUsers();
                void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
              }}
              className="inline-flex min-h-8 items-center rounded-lg border border-[var(--brand-aqua-border)] bg-white px-3 py-1 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8]"
            >
              Atualizar
            </button>
          </div>
        </div>
      </section>

      {overviewError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900"
        >
          {overviewError}
        </div>
      )}

      {/* Compact KPI Strip */}
      <section aria-label="Indicadores operacionais de hoje">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--brand-aqua-border)] bg-white px-4 py-3 shadow-xs">
            <span className="text-xs font-semibold text-slate-600">Agendamentos hoje</span>
            <span className="text-2xl font-bold tabular-nums text-[#263547]">
              {isLoadingOverview ? "—" : (counts?.totalAppointments ?? 0)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-4 py-3 shadow-xs">
            <span className="text-xs font-semibold text-amber-800">Aguardando</span>
            <span className="text-2xl font-bold tabular-nums text-amber-800">
              {isLoadingOverview ? "—" : (counts?.waiting ?? 0)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#9ED8DF] bg-[#E6F6F8]/60 px-4 py-3 shadow-xs">
            <span className="text-xs font-semibold text-[#1E7A84]">Em Atendimento</span>
            <span className="text-2xl font-bold tabular-nums text-[#1E7A84]">
              {isLoadingOverview ? "—" : (counts?.inProgress ?? 0)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-3 shadow-xs">
            <span className="text-xs font-semibold text-emerald-800">Finalizados</span>
            <span className="text-2xl font-bold tabular-nums text-emerald-800">
              {isLoadingOverview ? "—" : (counts?.finished ?? 0)}
            </span>
          </div>
        </div>
      </section>

      {/* Resumo Operacional do Dia */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#263547]">Resumo Operacional do Dia</h2>
            <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
              {formatDateBahiaLabel(dailyReport?.dateBahia ?? reportDate)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dailyReportDate" className="sr-only">
              Data do resumo operacional
            </label>
            <input
              id="dailyReportDate"
              type="date"
              aria-label="Selecionar data do resumo operacional"
              value={reportDate}
              onChange={(event) => {
                const nextDate = event.target.value;
                setReportDate(nextDate.length > 0 ? nextDate : getTodayBahiaDateString());
              }}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
            />
            <a
              href={`/api/v1/admin/reports/daily?date=${encodeURIComponent(reportDate)}&format=csv`}
              download={`clinica-chang-resumo-${reportDate}.csv`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1E7A84] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#176169] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF] focus-visible:ring-offset-1"
            >
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
              Exportar CSV (Excel)
            </a>
          </div>
        </div>

        {dailyReportError !== null && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
          >
            {dailyReportError}
          </div>
        )}

        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <caption className="sr-only">Resumo operacional do dia por profissional</caption>
            <thead>
              <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Profissional</th>
                <th className="px-2.5 py-2 text-right">Finalizados</th>
                <th className="px-2.5 py-2 text-right">Em Atendimento</th>
                <th className="px-2.5 py-2 text-right">Aguardando</th>
                <th className="px-2.5 py-2 text-right">Faltas</th>
                <th className="px-2.5 py-2 text-right">Espera Média</th>
                <th className="py-2 pl-2.5 text-right">Consulta Média</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingDailyReport ? (
                <tr>
                  <td colSpan={7} className="py-5 text-center text-slate-400">
                    Carregando resumo operacional do dia...
                  </td>
                </tr>
              ) : dailyReport === null || dailyReport.professionals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-5 text-center text-slate-500">
                    Nenhum atendimento registrado nesta data.
                  </td>
                </tr>
              ) : (
                dailyReport.professionals.map((row) => (
                  <tr key={row.professionalId} className="hover:bg-[#F4FAFB]">
                    <td className="py-2 pr-3 font-semibold text-[#263547]">
                      {row.professionalName}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-emerald-800">
                      {row.finishedCount}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-[#1E7A84]">
                      {row.inProgressCount}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums font-medium text-amber-800">
                      {row.waitingCount}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-700">
                      {row.noShowCount}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums whitespace-nowrap text-slate-700">
                      {formatMinutesMetric(row.avgWaitMinutes)}
                    </td>
                    <td className="py-2 pl-2.5 text-right tabular-nums whitespace-nowrap text-slate-700">
                      {formatMinutesMetric(row.avgConsultationMinutes)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {!isLoadingDailyReport && dailyReport !== null && (
              <tfoot>
                <tr className="border-t-2 border-[#C3E7EC] bg-[#E6F6F8]/55 font-bold text-[#263547]">
                  <td className="py-2 pr-3">Total da Clínica</td>
                  <td className="px-2.5 py-2 text-right tabular-nums text-emerald-900">
                    {dailyReport.totals.finishedCount}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums text-[#1E7A84]">
                    {dailyReport.totals.inProgressCount}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums text-amber-900">
                    {dailyReport.totals.waitingCount}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums">
                    {dailyReport.totals.noShowCount}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums whitespace-nowrap">
                    {formatMinutesMetric(dailyReport.totals.avgWaitMinutes)}
                  </td>
                  <td className="py-2 pl-2.5 text-right tabular-nums whitespace-nowrap">
                    {formatMinutesMetric(dailyReport.totals.avgConsultationMinutes)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* Dados da Clínica (PDFs) */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#263547]">Dados da Clínica (PDFs)</h2>
            {clinicSettings !== null && (
              <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E7A84]">
                {clinicSettings.source === "database"
                  ? "Cabeçalho personalizado"
                  : "Padrão do sistema"}
              </span>
            )}
          </div>

          <button
            type="button"
            aria-expanded={isClinicSettingsExpanded}
            onClick={() => setIsClinicSettingsExpanded((prev) => !prev)}
            className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#263547] transition-colors hover:bg-slate-50"
          >
            {isClinicSettingsExpanded ? "Recolher" : "Expandir"}
          </button>
        </div>

        {!isClinicSettingsExpanded && clinicSettings !== null && (
          <p className="mt-2 truncate text-xs text-slate-600">
            <span className="font-semibold text-[#263547]">{clinicSettings.clinicName}</span>
            {" • "}
            {clinicSettings.city}
            {clinicSettings.cnpj !== null && clinicSettings.cnpj.length > 0
              ? ` • CNPJ ${clinicSettings.cnpj}`
              : ""}
          </p>
        )}

        {isClinicSettingsExpanded && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            {clinicSettingsError !== null && (
              <div
                role="alert"
                className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
              >
                {clinicSettingsError}
              </div>
            )}

            {clinicSettingsFeedback !== null && (
              <div
                role="status"
                className={`mb-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                  clinicSettingsFeedback.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                {clinicSettingsFeedback.message}
              </div>
            )}

            {isLoadingClinicSettings ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
                <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
                <div className="h-9 animate-pulse rounded-lg bg-slate-100 sm:col-span-2" />
              </div>
            ) : (
              <form
                onSubmit={(event) => {
                  void handleSaveClinicSettings(event);
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="clinicSettingsName"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Nome da Clínica <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id="clinicSettingsName"
                      type="text"
                      required
                      minLength={2}
                      maxLength={160}
                      value={clinicName}
                      onChange={(e) => setClinicName(e.target.value)}
                      placeholder="Ex.: Clínica Médica Chang"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="clinicSettingsCity"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Cidade/UF <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id="clinicSettingsCity"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={clinicCity}
                      onChange={(e) => setClinicCity(e.target.value)}
                      placeholder="Ex.: Salvador/BA"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="clinicSettingsAddress"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Endereço completo <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id="clinicSettingsAddress"
                      type="text"
                      required
                      minLength={5}
                      maxLength={500}
                      value={clinicAddress}
                      onChange={(e) => setClinicAddress(e.target.value)}
                      placeholder="Ex.: Av. Tancredo Neves, 1000 — Caminho das Árvores, CEP 41820-020"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="clinicSettingsPhone"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Telefone
                    </label>
                    <input
                      id="clinicSettingsPhone"
                      type="text"
                      maxLength={40}
                      value={clinicPhone}
                      onChange={(e) => setClinicPhone(e.target.value)}
                      placeholder="Ex.: (71) 3333-4444"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="clinicSettingsEmail"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      E-mail
                    </label>
                    <input
                      id="clinicSettingsEmail"
                      type="email"
                      maxLength={160}
                      value={clinicEmail}
                      onChange={(e) => setClinicEmail(e.target.value)}
                      placeholder="Ex.: contato@clinicachang.com.br"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="clinicSettingsCnpj"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      CNPJ
                    </label>
                    <input
                      id="clinicSettingsCnpj"
                      type="text"
                      maxLength={32}
                      value={clinicCnpj}
                      onChange={(e) => setClinicCnpj(e.target.value)}
                      placeholder="Ex.: 00.000.000/0001-00"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="clinicSettingsCnes"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      CNES (opcional)
                    </label>
                    <input
                      id="clinicSettingsCnes"
                      type="text"
                      maxLength={32}
                      value={clinicCnes}
                      onChange={(e) => setClinicCnes(e.target.value)}
                      placeholder="Ex.: 1234567"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                  <p className="text-[11px] text-slate-500">
                    {clinicSettings?.updatedAt !== null && clinicSettings?.updatedAt !== undefined
                      ? `Última atualização: ${formatDateTimeBahia(clinicSettings.updatedAt)}`
                      : "Estas informações aparecem no cabeçalho dos documentos PDF emitidos."}
                  </p>
                  <button
                    type="submit"
                    disabled={isSavingClinicSettings}
                    className="inline-flex min-h-8 items-center rounded-lg bg-[#1E7A84] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#176169] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF] focus-visible:ring-offset-1 disabled:opacity-60"
                  >
                    {isSavingClinicSettings ? "Salvando..." : "Salvar Dados"}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Equipe e Usuários */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-[#263547]">Equipe e Usuários</h2>
            <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
              {isLoadingUsers ? "—" : users.length}
            </span>
          </div>

          <button
            type="button"
            onClick={openCreateUserModal}
            className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#263547] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF] focus-visible:ring-offset-1"
          >
            + Novo Usuário
          </button>
        </div>

        {usersError !== null && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
          >
            {usersError}
          </div>
        )}

        {userFeedback !== null && (
          <div
            role="status"
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              userFeedback.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {userFeedback.message}
          </div>
        )}

        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <caption className="sr-only">Lista de usuários e equipe cadastrados</caption>
            <thead>
              <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Nome</th>
                <th className="px-2.5 py-2">Usuário / E-mail</th>
                <th className="px-2.5 py-2">Perfis</th>
                <th className="px-2.5 py-2">Registro</th>
                <th className="px-2.5 py-2">Status</th>
                <th className="py-2 pl-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingUsers ? (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-slate-400">
                    Carregando equipe e usuários...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-slate-500">
                    Nenhum usuário cadastrado.
                  </td>
                </tr>
              ) : (
                users.map((user) => (
                  <tr key={user.id} className="content-auto-row hover:bg-[#F4FAFB]">
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-[#263547]">{user.fullName}</p>
                    </td>
                    <td className="px-2.5 py-2 text-slate-700">{user.email}</td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-wrap gap-1">
                        {user.roles.map((role) => (
                          <span
                            key={role}
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getUserRolePillClasses(
                              role,
                            )}`}
                          >
                            {USER_ROLE_PILL_LABELS[role]}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">
                      {user.professional !== null ? (
                        <div>
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              user.professional.councilType === "CRP"
                                ? "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200"
                                : "bg-sky-50 text-[#263547] ring-1 ring-sky-200"
                            }`}
                          >
                            {user.professional.councilType} {user.professional.councilNumber}-
                            {user.professional.councilUf}
                          </span>
                          {user.professional.rqe !== null && user.professional.rqe.length > 0 && (
                            <p className="mt-0.5 text-[10px] text-slate-500">
                              RQE {user.professional.rqe}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          user.isActive
                            ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {user.isActive ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td className="py-2 pl-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          aria-label={`Editar usuário ${user.fullName}`}
                          onClick={() => {
                            openEditUserModal(user);
                          }}
                          className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#263547] transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF]"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          aria-label={`Redefinir senha de ${user.fullName}`}
                          onClick={() => {
                            setResetPasswordUser(user);
                            setResetPasswordValue("");
                            setResetPasswordError(null);
                          }}
                          className="inline-flex min-h-7 items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/70 px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF]"
                        >
                          Redefinir Senha
                        </button>
                        <button
                          type="button"
                          disabled={togglingUserId === user.id}
                          aria-label={
                            user.isActive
                              ? `Desativar usuário ${user.fullName}`
                              : `Ativar usuário ${user.fullName}`
                          }
                          onClick={() => {
                            void handleToggleUserActive(user);
                          }}
                          className={`inline-flex min-h-7 items-center rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                            user.isActive
                              ? "border border-slate-300 bg-white text-[#263547] hover:bg-slate-100"
                              : "bg-[#1E7A84] text-white hover:bg-[#176169]"
                          }`}
                        >
                          {togglingUserId === user.id
                            ? "Salvando..."
                            : user.isActive
                              ? "Desativar"
                              : "Ativar"}
                        </button>
                        <button
                          type="button"
                          aria-label={`Excluir usuário ${user.fullName}`}
                          onClick={() => {
                            openDeleteDialog({ kind: "user", user });
                          }}
                          className="inline-flex min-h-7 items-center rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                        >
                          Excluir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Consultórios / Salas + Especialidades */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Consultórios / Salas */}
        <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#263547]">Consultórios / Salas</h2>
              <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
                {overview?.rooms.length ?? 0}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsCreateRoomOpen((prev) => !prev);
                setCreateRoomError(null);
              }}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#1E7A84] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#176169]"
            >
              {isCreateRoomOpen ? "Fechar" : "+ Novo Consultório"}
            </button>
          </div>

          {isCreateRoomOpen && (
            <form
              onSubmit={(event) => {
                void handleCreateRoom(event);
              }}
              className="mt-3 space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#263547]">Cadastrar Consultório</span>
              </div>

              {createRoomError !== null && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-900"
                >
                  {createRoomError}
                </div>
              )}

              <div>
                <label
                  htmlFor="newRoomName"
                  className="block text-[11px] font-semibold text-[#263547]"
                >
                  Nome <span className="text-rose-600">*</span>
                </label>
                <input
                  id="newRoomName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Ex.: Consultório 04 - Ginecologia"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div>
                <label
                  htmlFor="newRoomDescription"
                  className="block text-[11px] font-semibold text-[#263547]"
                >
                  Descrição (opcional)
                </label>
                <input
                  id="newRoomDescription"
                  type="text"
                  maxLength={300}
                  value={newRoomDescription}
                  onChange={(e) => setNewRoomDescription(e.target.value)}
                  placeholder="Ex.: Sala equipada para consultas ambulatoriais"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isCreatingRoom}
                  onClick={() => {
                    setIsCreateRoomOpen(false);
                    setCreateRoomError(null);
                  }}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingRoom}
                  className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                >
                  {isCreatingRoom ? "Salvando..." : "Salvar"}
                </button>
              </div>
            </form>
          )}

          {roomFeedback !== null && (
            <div
              role="status"
              className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                roomFeedback.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              {roomFeedback.message}
            </div>
          )}

          <div className="mt-3 space-y-2">
            {isLoadingOverview ? (
              <div className="space-y-2">
                <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
              </div>
            ) : overview !== null && overview.rooms.length > 0 ? (
              overview.rooms.map((room) =>
                editingRoomId === room.id ? (
                  <form
                    key={room.id}
                    onSubmit={(event) => {
                      void handleSaveRoomEdit(event, room);
                    }}
                    className="space-y-2 rounded-xl border border-[#1E7A84] bg-[#F4FAFB] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#263547]">
                        Editar Consultório {room.code}
                      </span>
                    </div>

                    {editRoomError !== null && (
                      <div
                        role="alert"
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-900"
                      >
                        {editRoomError}
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor={`editRoomName-${room.id}`}
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Nome <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id={`editRoomName-${room.id}`}
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={editRoomName}
                        onChange={(e) => setEditRoomName(e.target.value)}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`editRoomDescription-${room.id}`}
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Descrição (opcional)
                      </label>
                      <input
                        id={`editRoomDescription-${room.id}`}
                        type="text"
                        maxLength={300}
                        value={editRoomDescription}
                        onChange={(e) => setEditRoomDescription(e.target.value)}
                        placeholder="Ex.: Sala equipada para consultas ambulatoriais"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={isSavingRoomEdit}
                        onClick={cancelEditRoom}
                        className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={isSavingRoomEdit}
                        className="inline-flex min-h-7 items-center rounded-lg bg-[#263547] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                      >
                        {isSavingRoomEdit ? "Salvando..." : "Salvar"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    key={room.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F4FAFB]/70 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[#263547] px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {room.code}
                        </span>
                        <p className="truncate text-xs font-semibold text-[#263547]">
                          {room.namePt}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {ROOM_TYPE_LABELS[room.roomType]}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          room.isActive
                            ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {room.isActive ? "Ativo" : "Inativo"}
                      </span>
                      <button
                        type="button"
                        aria-label={`Editar consultório ${room.namePt}`}
                        onClick={() => {
                          openEditRoom(room);
                        }}
                        className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-[#263547] transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF]"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={togglingRoomId === room.id}
                        aria-label={
                          room.isActive
                            ? `Inativar consultório ${room.namePt}`
                            : `Ativar consultório ${room.namePt}`
                        }
                        onClick={() => {
                          void handleToggleRoom(room);
                        }}
                        className={`inline-flex min-h-7 items-center rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                          room.isActive
                            ? "border border-slate-300 bg-white text-[#263547] hover:bg-slate-100"
                            : "bg-[#1E7A84] text-white hover:bg-[#176169]"
                        }`}
                      >
                        {togglingRoomId === room.id
                          ? "Salvando..."
                          : room.isActive
                            ? "Inativar"
                            : "Ativar"}
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir consultório ${room.namePt}`}
                        onClick={() => {
                          openDeleteDialog({ kind: "room", room });
                        }}
                        className="inline-flex min-h-7 items-center rounded-lg border border-rose-200 bg-rose-50/70 px-2 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                      >
                        Excluir
                      </button>
                    </div>
                  </div>
                ),
              )
            ) : (
              <p className="text-xs text-slate-500">Nenhum consultório cadastrado.</p>
            )}
          </div>
        </section>

        {/* Especialidades */}
        <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#263547]">Especialidades</h2>
              <span className="rounded-full bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
                {overview?.specialties.length ?? 0}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsCreateSpecialtyOpen((prev) => !prev);
                setCreateSpecialtyError(null);
              }}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#1E7A84] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#176169]"
            >
              {isCreateSpecialtyOpen ? "Fechar" : "+ Nova Especialidade"}
            </button>
          </div>

          {isCreateSpecialtyOpen && (
            <form
              onSubmit={(event) => {
                void handleCreateSpecialty(event);
              }}
              className="mt-3 space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#263547]">Cadastrar Especialidade</span>
              </div>

              {createSpecialtyError !== null && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-900"
                >
                  {createSpecialtyError}
                </div>
              )}

              <div>
                <label
                  htmlFor="newSpecialtyName"
                  className="block text-[11px] font-semibold text-[#263547]"
                >
                  Nome <span className="text-rose-600">*</span>
                </label>
                <input
                  id="newSpecialtyName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={newSpecialtyName}
                  onChange={(e) => setNewSpecialtyName(e.target.value)}
                  placeholder="Ex.: Cardiologia"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="newSpecialtyDuration"
                    className="block text-[11px] font-semibold text-[#263547]"
                  >
                    Duração padrão (min) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="newSpecialtyDuration"
                    type="number"
                    required
                    min={5}
                    max={240}
                    step={5}
                    value={newSpecialtyDuration}
                    onChange={(e) => setNewSpecialtyDuration(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="newSpecialtyDomain"
                    className="block text-[11px] font-semibold text-[#263547]"
                  >
                    Tipo de Prontuário <span className="text-rose-600">*</span>
                  </label>
                  <select
                    id="newSpecialtyDomain"
                    value={newSpecialtyDomain}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === "MEDICAL" || value === "PSYCHOLOGY") {
                        setNewSpecialtyDomain(value);
                      }
                    }}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                  >
                    <option value="MEDICAL">Médico (CRM)</option>
                    <option value="PSYCHOLOGY">Psicológico (CRP)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isCreatingSpecialty}
                  onClick={() => {
                    setIsCreateSpecialtyOpen(false);
                    setCreateSpecialtyError(null);
                  }}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingSpecialty}
                  className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3 py-1 text-xs font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                >
                  {isCreatingSpecialty ? "Salvando..." : "Salvar"}
                </button>
              </div>
            </form>
          )}

          {specialtyFeedback !== null && (
            <div
              role="status"
              className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                specialtyFeedback.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              {specialtyFeedback.message}
            </div>
          )}

          <div className="mt-3 space-y-2">
            {isLoadingOverview ? (
              <div className="space-y-2">
                <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
              </div>
            ) : overview !== null && overview.specialties.length > 0 ? (
              overview.specialties.map((spec) =>
                editingSpecialtyId === spec.id ? (
                  <form
                    key={spec.id}
                    onSubmit={(event) => {
                      void handleSaveSpecialtyEdit(event, spec);
                    }}
                    className="space-y-2 rounded-xl border border-[#1E7A84] bg-[#F4FAFB] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#263547]">
                        Editar Especialidade
                      </span>
                    </div>

                    {editSpecialtyError !== null && (
                      <div
                        role="alert"
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-900"
                      >
                        {editSpecialtyError}
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor={`editSpecialtyName-${spec.id}`}
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Nome <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id={`editSpecialtyName-${spec.id}`}
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={editSpecialtyName}
                        onChange={(e) => setEditSpecialtyName(e.target.value)}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={`editSpecialtyDuration-${spec.id}`}
                          className="block text-[11px] font-semibold text-[#263547]"
                        >
                          Duração padrão (min) <span className="text-rose-600">*</span>
                        </label>
                        <input
                          id={`editSpecialtyDuration-${spec.id}`}
                          type="number"
                          required
                          min={5}
                          max={240}
                          step={5}
                          value={editSpecialtyDuration}
                          onChange={(e) => setEditSpecialtyDuration(e.target.value)}
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`editSpecialtyDomain-${spec.id}`}
                          className="block text-[11px] font-semibold text-[#263547]"
                        >
                          Tipo de Prontuário <span className="text-rose-600">*</span>
                        </label>
                        <select
                          id={`editSpecialtyDomain-${spec.id}`}
                          value={editSpecialtyDomain}
                          onChange={(e) => {
                            const value = e.target.value;
                            if (value === "MEDICAL" || value === "PSYCHOLOGY") {
                              setEditSpecialtyDomain(value);
                            }
                          }}
                          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                        >
                          <option value="MEDICAL">Médico (CRM)</option>
                          <option value="PSYCHOLOGY">Psicológico (CRP)</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={isSavingSpecialtyEdit}
                        onClick={cancelEditSpecialty}
                        className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={isSavingSpecialtyEdit}
                        className="inline-flex min-h-7 items-center rounded-lg bg-[#263547] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1B2735] disabled:opacity-60"
                      >
                        {isSavingSpecialtyEdit ? "Salvando..." : "Salvar"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div
                    key={spec.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F4FAFB]/70 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-xs font-semibold text-[#263547]">
                          {spec.namePt}
                        </p>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            spec.recordDomain === "PSYCHOLOGY"
                              ? "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200"
                              : "bg-[#E6F6F8] text-[#1E7A84] ring-1 ring-[#C3E7EC]"
                          }`}
                        >
                          {RECORD_DOMAIN_LABELS[spec.recordDomain]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                        Duração padrão: {spec.defaultDurationMin} min
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          spec.isActive
                            ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {spec.isActive ? "Ativa" : "Inativa"}
                      </span>
                      <button
                        type="button"
                        aria-label={`Editar especialidade ${spec.namePt}`}
                        onClick={() => {
                          openEditSpecialty(spec);
                        }}
                        className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-[#263547] transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF]"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={togglingSpecialtyId === spec.id}
                        aria-label={
                          spec.isActive
                            ? `Inativar especialidade ${spec.namePt}`
                            : `Ativar especialidade ${spec.namePt}`
                        }
                        onClick={() => {
                          void handleToggleSpecialtyActive(spec);
                        }}
                        className={`inline-flex min-h-7 items-center rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                          spec.isActive
                            ? "border border-slate-300 bg-white text-[#263547] hover:bg-slate-100"
                            : "bg-[#1E7A84] text-white hover:bg-[#176169]"
                        }`}
                      >
                        {togglingSpecialtyId === spec.id
                          ? "Salvando..."
                          : spec.isActive
                            ? "Inativar"
                            : "Ativar"}
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir especialidade ${spec.namePt}`}
                        onClick={() => {
                          openDeleteDialog({ kind: "specialty", specialty: spec });
                        }}
                        className="inline-flex min-h-7 items-center rounded-lg border border-rose-200 bg-rose-50/70 px-2 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                      >
                        Excluir
                      </button>
                    </div>
                  </div>
                ),
              )
            ) : (
              <p className="text-xs text-slate-500">Nenhuma especialidade cadastrada.</p>
            )}
          </div>
        </section>
      </div>

      {/* Profissionais */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#263547]">Corpo Clínico / Profissionais</h2>
          <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
            {overview?.professionals.length ?? 0} profissionais
          </span>
        </div>

        {/* Professionals Table */}
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <caption className="sr-only">Lista de profissionais do corpo clínico</caption>
            <thead>
              <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Profissional</th>
                <th className="px-2.5 py-2">Conselho</th>
                <th className="px-2.5 py-2">Especialidade / Título</th>
                <th className="px-2.5 py-2">Sala Padrão</th>
                <th className="py-2 pl-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingOverview ? (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-slate-400">
                    Carregando corpo clínico...
                  </td>
                </tr>
              ) : overview !== null && overview.professionals.length > 0 ? (
                overview.professionals.map((prof) => {
                  const defaultRoom =
                    prof.defaultRoomId !== null ? roomsById.get(prof.defaultRoomId) : undefined;
                  return (
                    <tr key={prof.id} className="hover:bg-[#F4FAFB]">
                      <td className="py-2 pr-3">
                        <p className="font-semibold text-[#263547]">{prof.fullName}</p>
                        <p className="text-[11px] text-slate-500">{prof.email}</p>
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            prof.councilType === "CRP"
                              ? "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200"
                              : "bg-sky-50 text-[#263547] ring-1 ring-sky-200"
                          }`}
                        >
                          {prof.councilType} {prof.councilNumber}-{prof.councilUf}
                        </span>
                        {prof.rqeNumber !== null && (
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            RQE {prof.rqeNumber}
                          </p>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-slate-700">{prof.signatureTitlePt}</td>
                      <td className="px-2.5 py-2 whitespace-nowrap text-slate-600">
                        {defaultRoom !== undefined
                          ? `${defaultRoom.code} • ${defaultRoom.namePt}`
                          : "—"}
                      </td>
                      <td className="py-2 pl-2.5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            prof.isActive
                              ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                              : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                          }`}
                        >
                          {prof.isActive ? "Ativo" : "Inativo"}
                        </span>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-slate-500">
                    Nenhum profissional cadastrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Registro de Atividades */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-bold text-[#263547]">Registro de Atividades</h2>

          <search
            aria-label="Filtrar registro de atividades"
            className="flex flex-wrap items-center gap-2"
          >
            <label htmlFor="auditActionFilter" className="sr-only">
              Atividade
            </label>
            <select
              id="auditActionFilter"
              aria-label="Filtrar por atividade"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setAuditOffset(0);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
            >
              {ACTION_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label htmlFor="auditResourceFilter" className="sr-only">
              Área
            </label>
            <select
              id="auditResourceFilter"
              aria-label="Filtrar por área"
              value={resourceTypeFilter}
              onChange={(e) => {
                setResourceTypeFilter(e.target.value);
                setAuditOffset(0);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
            >
              {RESOURCE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
              }}
              disabled={isLoadingAudit}
              className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] disabled:opacity-60"
            >
              {isLoadingAudit ? "Atualizando..." : "Atualizar"}
            </button>
          </search>
        </div>

        {auditError !== null && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            {auditError}
          </div>
        )}

        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <caption className="sr-only">Registro de atividades e auditoria do sistema</caption>
            <thead>
              <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Data e Hora</th>
                <th className="px-2.5 py-2">Usuário</th>
                <th className="px-2.5 py-2">Atividade</th>
                <th className="px-2.5 py-2">Área</th>
                <th className="py-2 pl-2.5 text-right">Origem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingAudit ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Carregando registro de atividades...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    Nenhuma atividade encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id} className="content-auto-row hover:bg-[#F4FAFB]">
                    <td className="py-2 pr-3 tabular-nums text-[11px] whitespace-nowrap text-slate-700">
                      {formatDateTimeBahia(log.createdAt)}
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#263547]">
                          {log.actorName ?? log.actorEmail ?? "Sistema"}
                        </span>
                        {log.actorRole !== null && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {ROLE_LABELS[log.actorRole] ?? log.actorRole}
                          </span>
                        )}
                      </div>
                      {log.actorEmail !== null && log.actorName !== null && (
                        <p className="text-[11px] text-slate-500">{log.actorEmail}</p>
                      )}
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${getActionBadgeClasses(
                          log.action,
                        )}`}
                      >
                        {ACTION_LABELS[log.action] ?? log.action}
                      </span>
                    </td>
                    <td className="px-2.5 py-2">
                      <p className="font-semibold text-[#263547]">
                        {RESOURCE_TYPE_LABELS[log.resourceType] ?? log.resourceType}
                      </p>
                    </td>
                    <td className="py-2 pl-2.5 text-right text-[11px] tabular-nums whitespace-nowrap text-slate-600">
                      {log.ipAddress ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
          <span className="tabular-nums">
            Exibindo{" "}
            <strong>
              {auditTotal === 0 ? 0 : auditOffset + 1}–
              {Math.min(auditOffset + auditLogs.length, auditTotal)}
            </strong>{" "}
            de <strong>{auditTotal}</strong> eventos
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasPreviousPage || isLoadingAudit}
              onClick={() => setAuditOffset((prev) => Math.max(0, prev - AUDIT_PAGE_SIZE))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={!hasNextPage || isLoadingAudit}
              onClick={() => setAuditOffset((prev) => prev + AUDIT_PAGE_SIZE)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Próxima
            </button>
          </div>
        </div>
      </section>

      {/* Modal: Criar / Editar Usuário */}
      {isUserModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isSavingUser) {
              closeUserModal();
            }
          }}
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 id="user-modal-title" className="text-base font-bold text-[#263547]">
                  {editingUser !== null ? "Editar Usuário" : "Novo Usuário"}
                </h3>
                {editingUser !== null && (
                  <p className="mt-0.5 text-xs text-slate-500">{editingUser.email}</p>
                )}
              </div>
              <button
                type="button"
                disabled={isSavingUser}
                onClick={closeUserModal}
                aria-label={
                  editingUser !== null ? "Fechar janela de edição" : "Fechar janela de cadastro"
                }
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#263547] disabled:opacity-50"
              >
                <svg
                  aria-hidden="true"
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleSubmitUser(event);
              }}
              className="mt-3 space-y-3"
            >
              {userFormError !== null && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
                >
                  {userFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="newUserFullName"
                  className="block text-[11px] font-semibold text-[#263547]"
                >
                  Nome completo <span className="text-rose-600">*</span>
                </label>
                <input
                  id="newUserFullName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={150}
                  value={newUserFullName}
                  onChange={(e) => setNewUserFullName(e.target.value)}
                  placeholder="Ex.: Dra. Maria Oliveira"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              {editingUser === null && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="newUserIdentifier"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Usuário ou E-mail <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id="newUserIdentifier"
                      type="text"
                      required
                      autoComplete="off"
                      value={newUserIdentifier}
                      onChange={(e) => setNewUserIdentifier(e.target.value)}
                      placeholder="ex: maria ou maria@clinicachang.cloud"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="newUserPassword"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Senha inicial <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id="newUserPassword"
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>
                </div>
              )}

              <fieldset>
                <legend className="block text-[11px] font-semibold text-[#263547]">
                  Perfis de acesso <span className="text-rose-600">*</span>
                </legend>
                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {USER_ROLE_OPTIONS.map((roleOption) => {
                    const checked = newUserRoles.includes(roleOption.value);
                    return (
                      <label
                        key={roleOption.value}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          checked
                            ? "border-[#1E7A84] bg-[#E6F6F8]/70 text-[#263547]"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleRole(roleOption.value)}
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E7A84]"
                        />
                        <span>{roleOption.label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {isClinicalRoleSelected && (
                <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
                  <p className="text-[11px] font-bold text-[#1E7A84]">
                    Dados do profissional de saúde
                  </p>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="newUserCouncilType"
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Conselho <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="newUserCouncilType"
                        value={newUserCouncilType}
                        onChange={(e) => {
                          const parsed = councilTypeSchema.safeParse(e.target.value);
                          if (parsed.success) {
                            setNewUserCouncilType(parsed.data);
                          }
                        }}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      >
                        <option value="CRM">CRM</option>
                        <option value="CRP">CRP</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="newUserCouncilNumber"
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Número <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="newUserCouncilNumber"
                        type="text"
                        required
                        value={newUserCouncilNumber}
                        onChange={(e) => setNewUserCouncilNumber(e.target.value)}
                        placeholder="Ex.: 12345"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="newUserCouncilUf"
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        UF <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="newUserCouncilUf"
                        type="text"
                        required
                        minLength={2}
                        maxLength={2}
                        value={newUserCouncilUf}
                        onChange={(e) => setNewUserCouncilUf(e.target.value.toUpperCase())}
                        placeholder="BA"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs uppercase text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="newUserRqe"
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        RQE (opcional)
                      </label>
                      <input
                        id="newUserRqe"
                        type="text"
                        value={newUserRqe}
                        onChange={(e) => setNewUserRqe(e.target.value)}
                        placeholder="Ex.: 9876"
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="newUserDefaultRoom"
                        className="block text-[11px] font-semibold text-[#263547]"
                      >
                        Consultório padrão
                      </label>
                      <select
                        id="newUserDefaultRoom"
                        value={newUserDefaultRoomId}
                        onChange={(e) => setNewUserDefaultRoomId(e.target.value)}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                      >
                        <option value="">Sem consultório padrão</option>
                        {(overview?.rooms ?? []).map((room) => (
                          <option key={room.id} value={room.id}>
                            {room.code} • {room.namePt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="newUserSignatureTitle"
                      className="block text-[11px] font-semibold text-[#263547]"
                    >
                      Título na assinatura (opcional)
                    </label>
                    <input
                      id="newUserSignatureTitle"
                      type="text"
                      maxLength={120}
                      value={newUserSignatureTitle}
                      onChange={(e) => setNewUserSignatureTitle(e.target.value)}
                      placeholder="Ex.: Médica Ginecologista / Psicóloga Clínica"
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                    />
                  </div>

                  {overview !== null && overview.specialties.length > 0 && (
                    <fieldset>
                      <legend className="block text-[11px] font-semibold text-[#263547]">
                        Especialidades
                      </legend>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {overview.specialties.map((spec) => {
                          const checked = newUserSpecialtyIds.includes(spec.id);
                          return (
                            <label
                              key={spec.id}
                              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                checked
                                  ? "border-[#1E7A84] bg-[#E6F6F8] text-[#1E7A84]"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleSpecialty(spec.id)}
                                className="h-3 w-3 rounded border-slate-300 accent-[#1E7A84]"
                              />
                              <span>{spec.namePt}</span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={isSavingUser}
                  onClick={closeUserModal}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingUser}
                  className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] disabled:opacity-60"
                >
                  {isSavingUser
                    ? editingUser !== null
                      ? "Salvando..."
                      : "Cadastrando..."
                    : editingUser !== null
                      ? "Salvar Alterações"
                      : "Cadastrar Usuário"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Redefinir Senha */}
      {resetPasswordUser !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-password-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isResettingPassword) {
              setResetPasswordUser(null);
              setResetPasswordValue("");
              setResetPasswordError(null);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h3 id="reset-password-modal-title" className="text-base font-bold text-[#263547]">
                Redefinir Senha
              </h3>
              <button
                type="button"
                disabled={isResettingPassword}
                onClick={() => {
                  setResetPasswordUser(null);
                  setResetPasswordValue("");
                  setResetPasswordError(null);
                }}
                aria-label="Fechar janela de redefinição de senha"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#263547] disabled:opacity-50"
              >
                <svg
                  aria-hidden="true"
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleResetPassword(event);
              }}
              className="mt-3 space-y-3"
            >
              <p className="text-xs text-slate-600">
                Definir nova senha de acesso para{" "}
                <strong className="text-[#263547]">{resetPasswordUser.fullName}</strong> (
                {resetPasswordUser.email}).
              </p>

              {resetPasswordError !== null && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
                >
                  {resetPasswordError}
                </div>
              )}

              <div>
                <label
                  htmlFor="resetPasswordInput"
                  className="block text-[11px] font-semibold text-[#263547]"
                >
                  Nova senha <span className="text-rose-600">*</span>
                </label>
                <input
                  id="resetPasswordInput"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={isResettingPassword}
                  onClick={() => {
                    setResetPasswordUser(null);
                    setResetPasswordValue("");
                    setResetPasswordError(null);
                  }}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isResettingPassword}
                  className="inline-flex min-h-8 items-center rounded-lg bg-[#263547] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] disabled:opacity-60"
                >
                  {isResettingPassword ? "Salvando..." : "Salvar Nova Senha"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmar Exclusão */}
      {deleteTarget !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-confirm-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#263547]/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeDeleteDialog();
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h3 id="delete-confirm-modal-title" className="text-base font-bold text-[#263547]">
                Confirmar Exclusão
              </h3>
              <button
                type="button"
                disabled={isDeletingResource || isDeactivatingFallback}
                onClick={closeDeleteDialog}
                aria-label="Fechar janela de confirmação de exclusão"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#263547] disabled:opacity-50"
              >
                <svg
                  aria-hidden="true"
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <p className="text-xs leading-relaxed text-slate-700">
                {deleteTarget.kind === "room" ? (
                  <>
                    Tem certeza que deseja excluir permanentemente o consultório{" "}
                    <strong className="text-[#263547]">
                      {deleteTarget.room.code} — {deleteTarget.room.namePt}
                    </strong>
                    ? Esta ação não poderá ser desfeita.
                  </>
                ) : deleteTarget.kind === "specialty" ? (
                  <>
                    Tem certeza que deseja excluir permanentemente a especialidade{" "}
                    <strong className="text-[#263547]">{deleteTarget.specialty.namePt}</strong>?
                    Esta ação não poderá ser desfeita.
                  </>
                ) : (
                  <>
                    Tem certeza que deseja excluir permanentemente o usuário{" "}
                    <strong className="text-[#263547]">{deleteTarget.user.fullName}</strong> (
                    {deleteTarget.user.email})? Esta ação não poderá ser desfeita.
                  </>
                )}
              </p>

              {deleteError !== null && (
                <div
                  role="alert"
                  className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                    deleteError.isInUseConflict
                      ? "border-amber-200 bg-amber-50 text-amber-950"
                      : "border-rose-200 bg-rose-50 text-rose-900"
                  }`}
                >
                  <p className="font-semibold">
                    {deleteError.isInUseConflict
                      ? "Exclusão permanente bloqueada por histórico vinculado"
                      : "Não foi possível concluir a exclusão"}
                  </p>
                  <p className="mt-1">{deleteError.message}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  disabled={isDeletingResource || isDeactivatingFallback}
                  onClick={closeDeleteDialog}
                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  {deleteError?.isInUseConflict === true ? "Fechar" : "Cancelar"}
                </button>

                {deleteError?.isInUseConflict === true ? (
                  (deleteTarget.kind === "room" && deleteTarget.room.isActive) ||
                  (deleteTarget.kind === "specialty" && deleteTarget.specialty.isActive) ||
                  (deleteTarget.kind === "user" && deleteTarget.user.isActive) ? (
                    <button
                      type="button"
                      disabled={isDeactivatingFallback}
                      onClick={() => {
                        void handleFallbackDeactivate();
                      }}
                      className="inline-flex min-h-8 items-center rounded-lg bg-[#1E7A84] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#176169] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9ED8DF] disabled:opacity-60"
                    >
                      {isDeactivatingFallback
                        ? "Atualizando..."
                        : deleteTarget.kind === "user"
                          ? "Desativar agora"
                          : "Inativar em vez de excluir"}
                    </button>
                  ) : null
                ) : (
                  <button
                    type="button"
                    disabled={isDeletingResource}
                    onClick={() => {
                      void handleConfirmDelete();
                    }}
                    className="inline-flex min-h-8 items-center rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:opacity-60"
                  >
                    {isDeletingResource ? "Excluindo..." : "Excluir permanentemente"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
