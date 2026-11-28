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

const overviewResponseSchema = z.object({
  data: overviewDtoSchema,
});

const toggleRoomResponseSchema = z.object({
  data: roomDtoSchema,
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

const apiErrorSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
});

const ROOM_TYPE_LABELS: Readonly<Record<RoomDto["roomType"], string>> = {
  GENERAL: "Consultório Geral",
  ULTRASOUND: "Ultrassonografia",
  PSYCHOLOGY: "Psicologia",
  PROCEDURE: "Procedimentos",
};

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
  { value: "ROOM_CREATED", label: "Consultório cadastrado" },
  { value: "ROOM_STATUS_UPDATED", label: "Status de consultório alterado" },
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

function formatDateBahiaLabel(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function getActionBadgeClasses(action: string): string {
  if (action.includes("DENIED") || action.includes("FAILED")) {
    return "bg-rose-50 text-rose-800 ring-1 ring-rose-200";
  }
  if (action.includes("SIGNED") || action.includes("CREATED")) {
    return "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200";
  }
  if (action.includes("PSYCHOLOGY")) {
    return "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200";
  }
  if (action.includes("UPDATED") || action.includes("TRANSITIONED")) {
    return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  }
  return "bg-[#E6F6F8] text-[#1E7A84] ring-1 ring-[#C3E7EC]";
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (parsed.success && parsed.data.error?.message !== undefined) {
    return parsed.data.error.message;
  }
  return fallback;
}

export function AdminDashboardClient() {
  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [togglingRoomId, setTogglingRoomId] = useState<string | null>(null);
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomDescription, setNewRoomDescription] = useState("");
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [createRoomError, setCreateRoomError] = useState<string | null>(null);
  const [roomFeedback, setRoomFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);

  const [auditLogs, setAuditLogs] = useState<readonly AuditLogItemDto[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [resourceTypeFilter, setResourceTypeFilter] = useState("");
  const [isLoadingAudit, setIsLoadingAudit] = useState(true);
  const [auditError, setAuditError] = useState<string | null>(null);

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

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadAuditLogs(auditOffset, actionFilter, resourceTypeFilter);
  }, [loadAuditLogs, auditOffset, actionFilter, resourceTypeFilter]);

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

      {/* Consultórios / Salas + Profissionais & Especialidades */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Consultórios / Salas */}
        <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs lg:col-span-5">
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
              overview.rooms.map((room) => (
                <div
                  key={room.id}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-[#F4FAFB]/70 px-3 py-2"
                >
                  <div className="min-w-0">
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

                  <div className="flex shrink-0 items-center gap-2">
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
                      disabled={togglingRoomId === room.id}
                      onClick={() => {
                        void handleToggleRoom(room);
                      }}
                      className={`inline-flex min-h-7 items-center rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                        room.isActive
                          ? "border border-slate-300 bg-white text-[#263547] hover:bg-slate-100"
                          : "bg-[#1E7A84] text-white hover:bg-[#176169]"
                      }`}
                    >
                      {togglingRoomId === room.id
                        ? "Salvando..."
                        : room.isActive
                          ? "Desativar"
                          : "Ativar"}
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-500">Nenhum consultório cadastrado.</p>
            )}
          </div>
        </section>

        {/* Profissionais & Especialidades */}
        <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#263547]">Profissionais & Especialidades</h2>
            <span className="rounded-full bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#1E7A84]">
              {overview?.professionals.length ?? 0} profissionais
            </span>
          </div>

          {/* Specialties Pills */}
          {overview !== null && overview.specialties.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-b border-slate-100 pb-3">
              {overview.specialties.map((spec) => (
                <span
                  key={spec.id}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    spec.recordDomain === "PSYCHOLOGY"
                      ? "border-indigo-200 bg-indigo-50 text-indigo-800"
                      : "border-[#C3E7EC] bg-[#E6F6F8] text-[#1E7A84]"
                  }`}
                >
                  <span>{spec.namePt}</span>
                  <span className="tabular-nums opacity-75">• {spec.defaultDurationMin} min</span>
                </span>
              ))}
            </div>
          )}

          {/* Professionals Table */}
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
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
      </div>

      {/* Registro de Atividades */}
      <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-bold text-[#263547]">Registro de Atividades</h2>

          <div className="flex flex-wrap items-center gap-2">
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
          </div>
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
                  <tr key={log.id} className="hover:bg-[#F4FAFB]">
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
    </div>
  );
}
