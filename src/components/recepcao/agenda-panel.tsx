"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  BIOLOGICAL_SEXES,
  ENCOUNTER_PRIORITIES,
  SCHEDULE_BLOCK_TYPES,
} from "@/db/schema/enums";
import type { AppointmentType, BiologicalSex, EncounterPriority } from "@/db/schema/enums";
import { stripNonDigits } from "@/lib/validators/br";
import { ScheduleConfigModal } from "./schedule-config-modal";
import { useAppointmentCheckIn } from "./use-appointment-check-in";
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_STATUS_STYLES,
  APPOINTMENT_TYPE_LABELS,
  appointmentsListResponseSchema,
  BAHIA_UTC_OFFSET,
  BIOLOGICAL_SEX_LABELS,
  formatIsoDateToBr,
  formatTimeBahia,
  getDatePartBahia,
  getPatientDisplayName,
  getTodayBahiaIso,
  parseApiError,
  patientDetailResponseSchema,
  patientsListResponseSchema,
  PRIORITY_LABELS,
} from "./types";
import type { AppointmentListItemDto, ClinicCatalogDto, PatientListItemDto } from "./types";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { appointmentConfirmationMessage, whatsAppHref } from "@/lib/client/patient-messages";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import {
  WhatsAppIcon,
  CloseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockSmallIcon,
  PlusSmallIcon,
  UserPlusSmallIcon,
} from "./agenda-panel-icons";

export interface AgendaPanelProps {
  readonly catalog: ClinicCatalogDto;
  readonly onCheckedIn?: () => void;
}

type AgendaViewMode = "day" | "week" | "list";

const slotAppointmentSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  professionalId: z.string(),
  specialtyId: z.string(),
  specialtyName: z.string(),
  roomId: z.string().nullable(),
  roomName: z.string().nullable(),
  scheduledStart: z.string(),
  scheduledEnd: z.string(),
  startLabel: z.string(),
  endLabel: z.string(),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  status: z.enum(APPOINTMENT_STATUSES),
  isWalkIn: z.boolean(),
  isEncaixe: z.boolean(),
  notes: z.string().nullable(),
  version: z.number(),
});

type SlotAppointmentDto = z.infer<typeof slotAppointmentSchema>;

const daySlotItemSchema = z.object({
  startIso: z.string(),
  endIso: z.string(),
  startLabel: z.string(),
  endLabel: z.string(),
  roomId: z.string().nullable(),
  status: z.enum(["FREE", "OCCUPIED", "BLOCKED"]),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  appointments: z.array(slotAppointmentSchema),
});

const professionalDaySlotGridSchema = z.object({
  professionalId: z.string(),
  professionalName: z.string(),
  councilLabel: z.string(),
  defaultSpecialtyId: z.string().nullable(),
  defaultSpecialtyName: z.string().nullable(),
  defaultRoomId: z.string().nullable(),
  defaultRoomName: z.string().nullable(),
  worksToday: z.boolean(),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  hasConfiguredSchedule: z.boolean(),
  slotDurationMinutes: z.number(),
  totalSlots: z.number(),
  bookedSlots: z.number(),
  freeSlots: z.number(),
  slots: z.array(daySlotItemSchema),
  offGridAppointments: z.array(slotAppointmentSchema),
});

type ProfessionalDayGridDto = z.infer<typeof professionalDaySlotGridSchema>;

const daySlotsResponseSchema = z.object({
  data: z.object({
    date: z.string(),
    dayOfWeek: z.number(),
    timezone: z.string(),
    professionals: z.array(professionalDaySlotGridSchema),
  }),
});

type DaySlotsGridDto = z.infer<typeof daySlotsResponseSchema>["data"];

const weekOccupancyProfessionalSchema = z.object({
  professionalId: z.string(),
  professionalName: z.string(),
  worksToday: z.boolean(),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  totalSlots: z.number(),
  bookedSlots: z.number(),
  freeSlots: z.number(),
});

const weekOccupancyDaySchema = z.object({
  date: z.string(),
  dayOfWeek: z.number(),
  label: z.string(),
  professionals: z.array(weekOccupancyProfessionalSchema),
});

const weekOccupancyResponseSchema = z.object({
  data: z.object({
    weekStart: z.string(),
    weekEnd: z.string(),
    timezone: z.string(),
    days: z.array(weekOccupancyDaySchema),
  }),
});

type WeekOccupancyDto = z.infer<typeof weekOccupancyResponseSchema>["data"];

const quickPatientCreatedResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    fullName: z.string(),
    socialName: z.string().nullable().optional(),
    phone: z.string().optional(),
  }),
});

interface ActionableAppointment {
  readonly id: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly roomId: string | null;
  readonly scheduledStart: string;
  readonly scheduledEnd: string;
  readonly version: number;
}

interface NewAppointmentFormState {
  patientId: string;
  professionalId: string;
  specialtyId: string;
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  appointmentType: AppointmentType;
  isWalkIn: boolean;
  allowOverlap: boolean;
  notes: string;
}

interface QuickPatientFormState {
  fullName: string;
  cpf: string;
  birthDate: string;
  biologicalSex: BiologicalSex;
  phone: string;
  motherName: string;
  guardianName: string;
  guardianRelationship: string;
}

interface RescheduleDraft {
  readonly appointmentId: string;
  readonly patientDisplayName: string;
  readonly version: number;
  date: string;
  startTime: string;
  endTime: string;
  professionalId: string;
  roomId: string;
}

interface CancelDraft {
  readonly appointmentId: string;
  readonly patientDisplayName: string;
  readonly version: number;
  reason: string;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    return getTodayBahiaIso();
  }
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(utc.getUTCFullYear()).padStart(4, "0");
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isMinorDateIso(birthDateIso: string, todayIso: string): boolean {
  const bParts = birthDateIso.split("-");
  const tParts = todayIso.split("-");
  if (bParts.length !== 3 || tParts.length !== 3) {
    return false;
  }
  const by = Number(bParts[0]);
  const bm = Number(bParts[1]);
  const bd = Number(bParts[2]);
  const ty = Number(tParts[0]);
  const tm = Number(tParts[1]);
  const td = Number(tParts[2]);
  if (
    Number.isNaN(by) ||
    Number.isNaN(bm) ||
    Number.isNaN(bd) ||
    Number.isNaN(ty) ||
    Number.isNaN(tm) ||
    Number.isNaN(td)
  ) {
    return false;
  }
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) {
    age -= 1;
  }
  return age >= 0 && age < 18;
}

function addMinutesToTime(timeHhMm: string, minutesToAdd: number): string {
  const parts = timeHhMm.split(":");
  const hours = Number(parts[0] ?? "9");
  const minutes = Number(parts[1] ?? "0");
  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return "09:30";
  }
  const totalMinutes = Math.min(23 * 60 + 55, hours * 60 + minutes + minutesToAdd);
  const nextHours = Math.floor(totalMinutes / 60);
  const nextMinutes = totalMinutes % 60;
  return `${String(nextHours).padStart(2, "0")}:${String(nextMinutes).padStart(2, "0")}`;
}

function createInitialQuickPatientState(): QuickPatientFormState {
  return {
    fullName: "",
    cpf: "",
    birthDate: "",
    biologicalSex: "FEMALE",
    phone: "",
    motherName: "",
    guardianName: "",
    guardianRelationship: "",
  };
}

export function AgendaPanel({ catalog, onCheckedIn }: AgendaPanelProps) {
  const clinicName = useActiveClinicName();
  const [viewMode, setViewMode] = useState<AgendaViewMode>("day");
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayBahiaIso());
  const [professionalFilter, setProfessionalFilter] = useState<string>("");

  // Data state per view mode
  const [dayGrid, setDayGrid] = useState<DaySlotsGridDto | null>(null);
  const [weekOccupancy, setWeekOccupancy] = useState<WeekOccupancyDto | null>(null);
  const [appointments, setAppointments] = useState<AppointmentListItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [actionBanner, setActionBanner] = useState<{
    readonly tone: "success" | "error";
    readonly text: string;
  } | null>(null);

  const [priorityByAppointment, setPriorityByAppointment] = useState<
    Record<string, EncounterPriority>
  >({});
  const [busyAppointmentId, setBusyAppointmentId] = useState<string | null>(null);
  const [whatsappBusyId, setWhatsappBusyId] = useState<string | null>(null);
  const patientPhoneCacheRef = useRef<Record<string, string>>({});

  // Schedule Config Modal state
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [scheduleModalProfId, setScheduleModalProfId] = useState<string | undefined>(undefined);

  // Quick-Book / Encaixe Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSlotPrefilled, setIsSlotPrefilled] = useState(false);
  const [patientSearchTerm, setPatientSearchTerm] = useState("");
  const [patientResults, setPatientResults] = useState<PatientListItemDto[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [selectedPatientLabel, setSelectedPatientLabel] = useState<string>("");
  const patientSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Inline Quick Patient Registration state
  const [showQuickPatientForm, setShowQuickPatientForm] = useState(false);
  const [quickPatientForm, setQuickPatientForm] = useState<QuickPatientFormState>(() =>
    createInitialQuickPatientState(),
  );
  const [isCreatingQuickPatient, setIsCreatingQuickPatient] = useState(false);
  const [quickPatientError, setQuickPatientError] = useState<string | null>(null);

  const [formState, setFormState] = useState<NewAppointmentFormState>(() => {
    const firstProf = catalog.professionals[0];
    const firstSpecId = firstProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "";
    const firstSpec = catalog.specialties.find((spec) => spec.id === firstSpecId);
    const defaultDuration = firstSpec?.defaultDurationMin ?? 30;
    return {
      patientId: "",
      professionalId: firstProf?.id ?? "",
      specialtyId: firstSpecId,
      roomId: firstProf?.defaultRoomId ?? "",
      date: getTodayBahiaIso(),
      startTime: "09:00",
      endTime: addMinutesToTime("09:00", defaultDuration),
      appointmentType: "FIRST_VISIT",
      isWalkIn: false,
      allowOverlap: false,
      notes: "",
    };
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Modal state for Reagendar
  const [rescheduleDraft, setRescheduleDraft] = useState<RescheduleDraft | null>(null);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [isRescheduling, setIsRescheduling] = useState(false);

  // Modal state for Cancelar
  const [cancelDraft, setCancelDraft] = useState<CancelDraft | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const beginViewRequest = useLatestRequest();

  const fetchActiveView = useCallback(async () => {
    const isLatest = beginViewRequest();
    setIsLoading(true);
    setLoadError(null);
    try {
      if (viewMode === "day") {
        const params = new URLSearchParams({ date: selectedDate, mode: "day" });
        if (professionalFilter.length > 0) {
          params.set("professionalId", professionalFilter);
        }
        const response = await apiFetch(`/api/v1/appointments/slots?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });

        let rawBody: unknown = null;
        try {
          rawBody = await response.json();
        } catch {
          rawBody = null;
        }
        if (!isLatest()) {
          return;
        }

        if (!response.ok) {
          const parsedErr = parseApiError(rawBody, "Não foi possível carregar a grade do dia.");
          setLoadError(parsedErr.message);
          return;
        }

        const parsed = daySlotsResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setLoadError("Formato inesperado ao carregar horários do dia.");
          return;
        }
        setDayGrid(parsed.data.data);
        return;
      }

      if (viewMode === "week") {
        const params = new URLSearchParams({ date: selectedDate, mode: "week" });
        if (professionalFilter.length > 0) {
          params.set("professionalId", professionalFilter);
        }
        const response = await apiFetch(`/api/v1/appointments/slots?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });

        let rawBody: unknown = null;
        try {
          rawBody = await response.json();
        } catch {
          rawBody = null;
        }
        if (!isLatest()) {
          return;
        }

        if (!response.ok) {
          const parsedErr = parseApiError(rawBody, "Não foi possível carregar a visão semanal.");
          setLoadError(parsedErr.message);
          return;
        }

        const parsed = weekOccupancyResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setLoadError("Formato inesperado ao carregar visão semanal.");
          return;
        }
        setWeekOccupancy(parsed.data.data);
        return;
      }

      const params = new URLSearchParams({ date: selectedDate });
      if (professionalFilter.length > 0) {
        params.set("professionalId", professionalFilter);
      }

      const response = await apiFetch(`/api/v1/appointments?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }
      if (!isLatest()) {
        return;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível carregar a agenda.");
        setLoadError(parsedErr.message);
        return;
      }

      const parsed = appointmentsListResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLoadError("Formato inesperado ao carregar agendamentos.");
        return;
      }
      setAppointments(parsed.data.data);
    } catch {
      if (isLatest()) {
        setLoadError("Erro de conexão ao buscar dados da agenda.");
      }
    } finally {
      if (isLatest()) {
        setIsLoading(false);
      }
    }
  }, [viewMode, selectedDate, professionalFilter, beginViewRequest]);

  useEffect(() => {
    void fetchActiveView();
  }, [fetchActiveView]);

  // Focus patient search input immediately when Quick-Book modal opens
  useEffect(() => {
    if (!isModalOpen) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      patientSearchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isModalOpen]);

  // Search patients while modal is open
  useEffect(() => {
    if (!isModalOpen) {
      return;
    }

    let isStale = false;
    const timer = setTimeout(() => {
      void (async () => {
        setIsSearchingPatients(true);
        try {
          const params = new URLSearchParams({ limit: "10" });
          if (patientSearchTerm.trim().length > 0) {
            params.set("q", patientSearchTerm.trim());
          }
          const response = await apiFetch(`/api/v1/patients?${params.toString()}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) {
            return;
          }
          const rawBody: unknown = await response.json();
          const parsed = patientsListResponseSchema.safeParse(rawBody);
          if (parsed.success && !isStale) {
            setPatientResults(parsed.data.data);
          }
        } catch {
          // Keep previous results on transient network error
        } finally {
          if (!isStale) {
            setIsSearchingPatients(false);
          }
        }
      })();
    }, 200);

    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [isModalOpen, patientSearchTerm]);

  function openQuickBookModal(prefill?: {
    readonly professionalId?: string;
    readonly specialtyId?: string | null;
    readonly roomId?: string | null;
    readonly date?: string;
    readonly startTime?: string;
    readonly endTime?: string;
    readonly isWalkIn?: boolean;
    readonly fromFreeSlot?: boolean;
  }): void {
    const targetProfId = prefill?.professionalId ?? professionalFilter;
    const defaultProf =
      catalog.professionals.find((prof) => prof.id === targetProfId) ?? catalog.professionals[0];
    const defaultSpecId =
      (prefill?.specialtyId !== undefined &&
      prefill.specialtyId !== null &&
      prefill.specialtyId.length > 0
        ? prefill.specialtyId
        : null) ??
      defaultProf?.specialtyIds[0] ??
      catalog.specialties[0]?.id ??
      "";
    const defaultSpec = catalog.specialties.find((spec) => spec.id === defaultSpecId);
    const duration = defaultSpec?.defaultDurationMin ?? 30;
    const startTime = prefill?.startTime ?? "09:00";
    const endTime = prefill?.endTime ?? addMinutesToTime(startTime, duration);
    const isWalkIn = prefill?.isWalkIn ?? false;

    setPatientSearchTerm("");
    setSelectedPatientLabel("");
    setSubmitError(null);
    setShowQuickPatientForm(false);
    setQuickPatientError(null);
    setQuickPatientForm(createInitialQuickPatientState());
    setIsSlotPrefilled(prefill?.fromFreeSlot === true);
    setFormState({
      patientId: "",
      professionalId: defaultProf?.id ?? "",
      specialtyId: defaultSpecId,
      roomId: prefill?.roomId ?? defaultProf?.defaultRoomId ?? "",
      date: prefill?.date ?? selectedDate,
      startTime,
      endTime,
      appointmentType: isWalkIn ? "WALK_IN" : "FIRST_VISIT",
      isWalkIn,
      allowOverlap: isWalkIn,
      notes: "",
    });
    setIsModalOpen(true);
  }

  function openScheduleConfig(profId?: string): void {
    setScheduleModalProfId(
      profId ?? (professionalFilter.length > 0 ? professionalFilter : undefined),
    );
    setIsScheduleModalOpen(true);
  }

  function handleProfessionalChange(nextProfId: string): void {
    const prof = catalog.professionals.find((item) => item.id === nextProfId);
    const nextSpecId =
      prof?.specialtyIds[0] ?? formState.specialtyId ?? catalog.specialties[0]?.id ?? "";
    const nextSpec = catalog.specialties.find((item) => item.id === nextSpecId);
    const duration = nextSpec?.defaultDurationMin ?? 30;

    setFormState((prev) => ({
      ...prev,
      professionalId: nextProfId,
      specialtyId: nextSpecId,
      roomId: prof?.defaultRoomId ?? prev.roomId,
      endTime: addMinutesToTime(prev.startTime, duration),
    }));
  }

  function handleSpecialtyChange(nextSpecId: string): void {
    const spec = catalog.specialties.find((item) => item.id === nextSpecId);
    const duration = spec?.defaultDurationMin ?? 30;
    setFormState((prev) => ({
      ...prev,
      specialtyId: nextSpecId,
      endTime: addMinutesToTime(prev.startTime, duration),
    }));
  }

  function handleStartTimeChange(nextStart: string): void {
    const spec = catalog.specialties.find((item) => item.id === formState.specialtyId);
    const duration = spec?.defaultDurationMin ?? 30;
    setFormState((prev) => ({
      ...prev,
      startTime: nextStart,
      endTime: addMinutesToTime(nextStart, duration),
    }));
  }

  async function handleCreateQuickPatient(): Promise<void> {
    if (isCreatingQuickPatient) {
      return;
    }
    setQuickPatientError(null);

    const trimmedName = quickPatientForm.fullName.trim();
    const cleanedPhone = stripNonDigits(quickPatientForm.phone);
    if (trimmedName.length < 2) {
      setQuickPatientError("Informe o nome completo do paciente.");
      return;
    }
    if (quickPatientForm.birthDate.length === 0) {
      setQuickPatientError("Informe a data de nascimento.");
      return;
    }
    if (cleanedPhone.length < 10 || cleanedPhone.length > 13) {
      setQuickPatientError("Informe um telefone válido com DDD (10 ou 11 dígitos).");
      return;
    }

    const todayIsoLocal = getTodayBahiaIso();
    const isMinor = isMinorDateIso(quickPatientForm.birthDate, todayIsoLocal);
    if (isMinor) {
      if (quickPatientForm.guardianName.trim().length < 2) {
        setQuickPatientError("Para menores de 18 anos, informe o nome do responsável legal.");
        return;
      }
      if (quickPatientForm.guardianRelationship.trim().length < 2) {
        setQuickPatientError("Para menores de 18 anos, informe o vínculo do responsável.");
        return;
      }
    }

    const trimmedMother = quickPatientForm.motherName.trim();
    const cleanedCpf = stripNonDigits(quickPatientForm.cpf);

    const payload: Record<string, unknown> = {
      fullName: trimmedName,
      birthDate: quickPatientForm.birthDate,
      biologicalSex: quickPatientForm.biologicalSex,
      phone: cleanedPhone,
      phoneIsWhatsapp: true,
      motherName: trimmedMother.length >= 2 ? trimmedMother : null,
      motherNameUnknown: trimmedMother.length < 2,
    };
    if (cleanedCpf.length > 0) {
      payload.cpf = cleanedCpf;
    }
    if (isMinor) {
      payload.guardianName = quickPatientForm.guardianName.trim();
      payload.guardianRelationship = quickPatientForm.guardianRelationship.trim();
    }

    setIsCreatingQuickPatient(true);
    try {
      const response = await apiFetch("/api/v1/patients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível cadastrar o paciente.");
        const detail = parsedErr.fieldMessages.length > 0 ? ` ${parsedErr.fieldMessages[0]}` : "";
        setQuickPatientError(`${parsedErr.message}${detail}`);
        return;
      }

      const parsed = quickPatientCreatedResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setQuickPatientError("Paciente criado, mas resposta inesperada do servidor.");
        return;
      }

      const created = parsed.data.data;
      const displayName =
        created.socialName !== undefined &&
        created.socialName !== null &&
        created.socialName.trim().length > 0
          ? created.socialName.trim()
          : created.fullName;

      if (created.phone !== undefined) {
        patientPhoneCacheRef.current[created.id] = created.phone;
      }

      setFormState((prev) => ({ ...prev, patientId: created.id }));
      setSelectedPatientLabel(displayName);
      setPatientSearchTerm(displayName);
      setShowQuickPatientForm(false);
      setQuickPatientForm(createInitialQuickPatientState());
      setSubmitError(null);
    } catch {
      setQuickPatientError("Erro de conexão ao cadastrar paciente.");
    } finally {
      setIsCreatingQuickPatient(false);
    }
  }

  async function handleCreateAppointment(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);

    if (formState.patientId.length === 0) {
      setSubmitError("Selecione ou cadastre um paciente para agendar.");
      return;
    }
    if (formState.professionalId.length === 0 || formState.specialtyId.length === 0) {
      setSubmitError("Selecione o profissional e a especialidade.");
      return;
    }

    setIsSubmitting(true);
    try {
      const scheduledStart = `${formState.date}T${formState.startTime}:00${BAHIA_UTC_OFFSET}`;
      const scheduledEnd = `${formState.date}T${formState.endTime}:00${BAHIA_UTC_OFFSET}`;

      const payload = {
        patientId: formState.patientId,
        professionalId: formState.professionalId,
        specialtyId: formState.specialtyId,
        roomId: formState.roomId.length > 0 ? formState.roomId : null,
        scheduledStart,
        scheduledEnd,
        appointmentType: formState.isWalkIn ? "WALK_IN" : formState.appointmentType,
        isWalkIn: formState.isWalkIn,
        allowOverlap: formState.allowOverlap || formState.isWalkIn,
        notes: formState.notes.trim().length > 0 ? formState.notes.trim() : null,
      };

      const response = await apiFetch("/api/v1/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível criar o agendamento.");
        setSubmitError(parsedErr.message);
        return;
      }

      setIsModalOpen(false);
      setActionBanner({
        tone: "success",
        text: `Agendamento confirmado para ${selectedPatientLabel || "o paciente"} às ${formState.startTime}.`,
      });
      await fetchActiveView();
    } catch {
      setSubmitError("Erro de conexão ao salvar agendamento.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleQuickStatusPatch(
    appointment: ActionableAppointment,
    targetStatus: "CONFIRMED" | "NO_SHOW",
  ): Promise<void> {
    if (actionBusyId !== null) {
      return;
    }
    setActionBanner(null);
    setBusyAppointmentId(appointment.id);

    try {
      const response = await apiFetch(`/api/v1/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          status: targetStatus,
          version: appointment.version,
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível atualizar o agendamento.");
        setActionBanner({ tone: "error", text: parsedErr.message });
        if (response.status === 409) {
          await fetchActiveView();
        }
        return;
      }

      setActionBanner({
        tone: "success",
        text:
          targetStatus === "CONFIRMED"
            ? `Presença confirmada para ${appointment.patientDisplayName}.`
            : `${appointment.patientDisplayName} marcado(a) como faltoso(a).`,
      });
      await fetchActiveView();
    } catch {
      setActionBanner({
        tone: "error",
        text: "Erro de conexão ao atualizar o agendamento.",
      });
    } finally {
      setBusyAppointmentId(null);
    }
  }

  function openRescheduleModal(appointment: ActionableAppointment): void {
    setRescheduleError(null);
    setRescheduleDraft({
      appointmentId: appointment.id,
      patientDisplayName: appointment.patientDisplayName,
      version: appointment.version,
      date: getDatePartBahia(appointment.scheduledStart),
      startTime: formatTimeBahia(appointment.scheduledStart),
      endTime: formatTimeBahia(appointment.scheduledEnd),
      professionalId: appointment.professionalId,
      roomId: appointment.roomId ?? "",
    });
  }

  async function handleRescheduleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (rescheduleDraft === null || isRescheduling) {
      return;
    }
    setRescheduleError(null);
    setIsRescheduling(true);

    try {
      const scheduledStart = `${rescheduleDraft.date}T${rescheduleDraft.startTime}:00${BAHIA_UTC_OFFSET}`;
      const scheduledEnd = `${rescheduleDraft.date}T${rescheduleDraft.endTime}:00${BAHIA_UTC_OFFSET}`;

      const response = await apiFetch(`/api/v1/appointments/${rescheduleDraft.appointmentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          professionalId: rescheduleDraft.professionalId,
          roomId: rescheduleDraft.roomId.length > 0 ? rescheduleDraft.roomId : null,
          scheduledStart,
          scheduledEnd,
          version: rescheduleDraft.version,
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível reagendar o atendimento.");
        setRescheduleError(parsedErr.message);
        return;
      }

      const patientName = rescheduleDraft.patientDisplayName;
      const nextTime = rescheduleDraft.startTime;
      setRescheduleDraft(null);
      setActionBanner({
        tone: "success",
        text: `Agendamento de ${patientName} reagendado para ${nextTime}.`,
      });
      await fetchActiveView();
    } catch {
      setRescheduleError("Erro de conexão ao reagendar o atendimento.");
    } finally {
      setIsRescheduling(false);
    }
  }

  function openCancelModal(appointment: ActionableAppointment): void {
    setCancelError(null);
    setCancelDraft({
      appointmentId: appointment.id,
      patientDisplayName: appointment.patientDisplayName,
      version: appointment.version,
      reason: "",
    });
  }

  async function handleCancelSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (cancelDraft === null || isCancelling) {
      return;
    }
    setCancelError(null);
    setIsCancelling(true);

    try {
      const trimmedReason = cancelDraft.reason.trim();
      const response = await apiFetch(`/api/v1/appointments/${cancelDraft.appointmentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          status: "CANCELLED",
          cancellationReason: trimmedReason.length > 0 ? trimmedReason : null,
          version: cancelDraft.version,
        }),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível cancelar o agendamento.");
        setCancelError(parsedErr.message);
        return;
      }

      const patientName = cancelDraft.patientDisplayName;
      setCancelDraft(null);
      setActionBanner({
        tone: "success",
        text: `Agendamento de ${patientName} cancelado.`,
      });
      await fetchActiveView();
    } catch {
      setCancelError("Erro de conexão ao cancelar o agendamento.");
    } finally {
      setIsCancelling(false);
    }
  }

  async function handleOpenWhatsApp(appointment: ActionableAppointment): Promise<void> {
    if (whatsappBusyId !== null) {
      return;
    }

    setWhatsappBusyId(appointment.id);
    try {
      let phone = patientPhoneCacheRef.current[appointment.patientId] ?? "";

      if (phone.length === 0) {
        const response = await apiFetch(`/api/v1/patients/${appointment.patientId}`, {
          credentials: "same-origin",
          cache: "no-store",
        });

        if (response.ok) {
          let rawBody: unknown = null;
          try {
            rawBody = await response.json();
          } catch {
            rawBody = null;
          }
          const parsed = patientDetailResponseSchema.safeParse(rawBody);
          if (parsed.success) {
            phone = parsed.data.data.phone;
            patientPhoneCacheRef.current[appointment.patientId] = phone;
          }
        }
      }

      const dateBr = formatIsoDateToBr(getDatePartBahia(appointment.scheduledStart));
      const timeBr = formatTimeBahia(appointment.scheduledStart);
      const { patientDisplayName, professionalName } = appointment;
      const message = appointmentConfirmationMessage(
        clinicName,
        patientDisplayName,
        dateBr,
        timeBr,
        professionalName,
      );
      const waUrl = whatsAppHref(phone, message);

      window.open(waUrl, "_blank", "noopener,noreferrer");
    } catch {
      setActionBanner({
        tone: "error",
        text: "Não foi possível abrir o WhatsApp para este paciente.",
      });
    } finally {
      setWhatsappBusyId(null);
    }
  }

  const checkIn = useAppointmentCheckIn({
    catalog,
    onSettled: async (appointment, priorityLevel, outcome) => {
      if (!outcome.ok) {
        setActionBanner({ tone: "error", text: outcome.message });
        if (outcome.status === 409) {
          await fetchActiveView();
        }
        return;
      }
      setActionBanner({
        tone: "success",
        text: `Check-in realizado! ${appointment.patientDisplayName} foi encaminhado(a) para a Sala de Espera (${PRIORITY_LABELS[priorityLevel]}).`,
      });
      await fetchActiveView();
      onCheckedIn?.();
    },
  });
  const actionBusyId = busyAppointmentId ?? checkIn.busyAppointmentId;

  function handleCheckIn(appointment: ActionableAppointment): void {
    if (actionBusyId !== null) {
      return;
    }
    setActionBanner(null);
    checkIn.requestCheckIn(appointment, priorityByAppointment[appointment.id] ?? "NORMAL");
  }

  const todayIso = getTodayBahiaIso();
  const tomorrowIso = addDaysIso(todayIso, 1);
  const isTodaySelected = selectedDate === todayIso;
  const isTomorrowSelected = selectedDate === tomorrowIso;
  const dateStepDelta = viewMode === "week" ? 7 : 1;

  const activeProf = catalog.professionals.find((prof) => prof.id === formState.professionalId);
  const availableSpecialties =
    activeProf !== undefined && activeProf.specialtyIds.length > 0
      ? catalog.specialties.filter((spec) => activeProf.specialtyIds.includes(spec.id))
      : catalog.specialties;
  const activeRoom = catalog.rooms.find((r) => r.id === formState.roomId);

  const workingProfessionals = dayGrid?.professionals.filter((prof) => prof.worksToday) ?? [];
  const offDutyProfessionals = dayGrid?.professionals.filter((prof) => !prof.worksToday) ?? [];

  function renderOccupiedCard(appt: SlotAppointmentDto, professionalName: string) {
    const actionable: ActionableAppointment = {
      id: appt.id,
      patientId: appt.patientId,
      patientDisplayName: appt.patientDisplayName,
      professionalId: appt.professionalId,
      professionalName,
      roomId: appt.roomId,
      scheduledStart: appt.scheduledStart,
      scheduledEnd: appt.scheduledEnd,
      version: appt.version,
    };

    const isScheduled = appt.status === "SCHEDULED";
    const isConfirmed = appt.status === "CONFIRMED";
    const isBusy = actionBusyId === appt.id;
    const selectedPriority: EncounterPriority = priorityByAppointment[appt.id] ?? "NORMAL";

    return (
      <div
        key={appt.id}
        className="rounded-lg border border-neutral-200 bg-white px-2.5 py-2 shadow-2xs transition-colors hover:border-primary-300"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded bg-primary-600 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
                {appt.startLabel}
              </span>
              <span className="truncate text-xs font-bold text-neutral-900">
                {appt.patientDisplayName}
              </span>
              {(appt.isEncaixe || appt.isWalkIn) && (
                <span className="inline-flex items-center rounded-full border border-warning-200 bg-warning-50 px-1.5 py-0.5 text-[10px] font-semibold text-warning-800">
                  Encaixe
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
              <span
                className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${APPOINTMENT_STATUS_STYLES[appt.status]}`}
              >
                {APPOINTMENT_STATUS_LABELS[appt.status]}
              </span>
              <span className="tabular-nums">
                {appt.startLabel}–{appt.endLabel}
              </span>
              <span>•</span>
              <span className="truncate">{APPOINTMENT_TYPE_LABELS[appt.appointmentType]}</span>
            </div>
            {appt.notes !== null && appt.notes.length > 0 && (
              <p className="mt-1 truncate text-[11px] text-neutral-500">Obs.: {appt.notes}</p>
            )}
          </div>
        </div>

        {(isScheduled || isConfirmed) && (
          <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-neutral-100 pt-2">
            {isScheduled && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  void handleQuickStatusPatch(actionable, "CONFIRMED");
                }}
                className="inline-flex h-7 items-center rounded-md bg-primary-600 px-2 text-[11px] font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-60"
              >
                Confirmar
              </button>
            )}

            {isConfirmed && getDatePartBahia(appt.scheduledStart) === todayIso && (
              <>
                <label htmlFor={`slot-prio-${appt.id}`} className="sr-only">
                  Prioridade de check-in
                </label>
                <select
                  id={`slot-prio-${appt.id}`}
                  value={selectedPriority}
                  onChange={(event) => {
                    const next = event.target.value;
                    if ((ENCOUNTER_PRIORITIES as readonly string[]).includes(next)) {
                      setPriorityByAppointment((prev) => ({
                        ...prev,
                        [appt.id]: next as EncounterPriority,
                      }));
                    }
                  }}
                  className="h-7 rounded-md border border-neutral-300 bg-white px-1.5 text-[11px] font-semibold text-neutral-800 focus:border-primary-600 focus:outline-none"
                >
                  {ENCOUNTER_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {PRIORITY_LABELS[priority]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    handleCheckIn(actionable);
                  }}
                  className="inline-flex h-7 items-center rounded-md bg-primary-600 px-2 text-[11px] font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-60"
                >
                  {isBusy ? "Enviando..." : "Check-in"}
                </button>
              </>
            )}

            <button
              type="button"
              disabled={isBusy || whatsappBusyId === appt.id}
              onClick={() => {
                void handleOpenWhatsApp(actionable);
              }}
              title={`Enviar confirmação por WhatsApp para ${appt.patientDisplayName}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-success-200 bg-success-50 px-2 text-[11px] font-semibold text-success-800 transition-colors hover:bg-success-100 disabled:opacity-60"
            >
              <WhatsAppIcon />
              <span>{whatsappBusyId === appt.id ? "..." : "WhatsApp"}</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => openRescheduleModal(actionable)}
              className="inline-flex h-7 items-center rounded-md border border-neutral-200 bg-primary-50 px-2 text-[11px] font-semibold text-neutral-900 transition-colors hover:bg-primary-100 disabled:opacity-60"
            >
              Reagendar
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleQuickStatusPatch(actionable, "NO_SHOW");
              }}
              className="inline-flex h-7 items-center rounded-md border border-warning-300 bg-white px-2 text-[11px] font-semibold text-warning-900 hover:bg-warning-50 disabled:opacity-60"
            >
              Faltou
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => openCancelModal(actionable)}
              className="inline-flex h-7 items-center rounded-md border border-danger-200 bg-white px-2 text-[11px] font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>
    );
  }

  function renderDoctorDayColumn(prof: ProfessionalDayGridDto, isSingleDoctorLayout: boolean) {
    const occupancyPct =
      prof.totalSlots > 0
        ? Math.min(100, Math.round((prof.bookedSlots / prof.totalSlots) * 100))
        : 0;
    const barColorClass =
      occupancyPct >= 100
        ? "bg-danger-500"
        : occupancyPct >= 80
          ? "bg-warning-500"
          : "bg-primary-600";

    return (
      <section
        key={prof.professionalId}
        aria-label={`Grade de ${prof.professionalName}`}
        className="flex flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs"
      >
        {/* Column Header */}
        <div className="border-b border-neutral-200 bg-primary-50/55 px-3.5 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="truncate text-sm font-bold text-neutral-900">
                  {prof.professionalName}
                </h3>
                {prof.defaultRoomName !== null && (
                  <span className="inline-flex shrink-0 items-center rounded-full border border-primary-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700">
                    {prof.defaultRoomName}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-neutral-600">
                {prof.defaultSpecialtyName ?? "Atendimento Clínico"}
                {" • "}
                <span className="tabular-nums text-neutral-500">{prof.councilLabel}</span>
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                openQuickBookModal({
                  professionalId: prof.professionalId,
                  specialtyId: prof.defaultSpecialtyId,
                  roomId: prof.defaultRoomId,
                  date: selectedDate,
                  isWalkIn: true,
                  fromFreeSlot: false,
                })
              }
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-primary-600/20 bg-white px-2 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-600 hover:text-white"
            >
              <PlusSmallIcon />
              <span>Encaixe</span>
            </button>
          </div>

          {/* Occupancy bar */}
          <div className="mt-2">
            <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
              <span className="text-neutral-900">
                {prof.bookedSlots}/{prof.totalSlots} ocupados
              </span>
              <span className={prof.freeSlots === 0 ? "text-warning-800" : "text-primary-700"}>
                {prof.freeSlots === 0
                  ? "Agenda lotada"
                  : `${prof.freeSlots} ${prof.freeSlots === 1 ? "horário livre" : "horários livres"}`}
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/90 ring-1 ring-neutral-200">
              <div
                className={`h-full rounded-full transition-all duration-300 ${barColorClass}`}
                style={{ width: `${occupancyPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Slots body */}
        <div
          className={`p-2.5 ${
            isSingleDoctorLayout ? "grid grid-cols-1 gap-2 md:grid-cols-2" : "space-y-1.5"
          }`}
        >
          {prof.slots.map((slot) => {
            if (slot.status === "FREE") {
              return (
                <button
                  key={slot.startIso}
                  type="button"
                  onClick={() =>
                    openQuickBookModal({
                      professionalId: prof.professionalId,
                      specialtyId: prof.defaultSpecialtyId,
                      roomId: slot.roomId ?? prof.defaultRoomId,
                      date: selectedDate,
                      startTime: slot.startLabel,
                      endTime: slot.endLabel,
                      isWalkIn: false,
                      fromFreeSlot: true,
                    })
                  }
                  className="group flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-neutral-200 bg-neutral-50/50 px-2.5 py-2 text-left transition-colors hover:border-primary-600 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center rounded bg-white px-1.5 py-0.5 text-xs font-bold tabular-nums text-neutral-900 ring-1 ring-neutral-200 group-hover:bg-primary-600 group-hover:text-white group-hover:ring-primary-600">
                      {slot.startLabel}
                    </span>
                    <span className="text-xs font-medium text-neutral-500 group-hover:text-neutral-900">
                      Disponível
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-primary-700 transition-colors group-hover:bg-white/90">
                    <PlusSmallIcon />
                    <span>Agendar</span>
                  </span>
                </button>
              );
            }

            if (slot.status === "BLOCKED") {
              const reasonText =
                slot.blockedReason !== undefined &&
                slot.blockedReason !== null &&
                slot.blockedReason.length > 0
                  ? slot.blockedReason
                  : "Horário indisponível";
              return (
                <div
                  key={slot.startIso}
                  aria-disabled="true"
                  className="flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-lg border border-warning-200/80 bg-warning-50/50 px-2.5 py-2 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="inline-flex shrink-0 items-center rounded bg-warning-100/80 px-1.5 py-0.5 text-xs font-bold tabular-nums text-warning-900 ring-1 ring-warning-200">
                      {slot.startLabel}
                    </span>
                    <span className="truncate text-xs font-medium text-warning-900/90">
                      Bloqueado — {reasonText}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div key={slot.startIso} className="space-y-1.5">
                {slot.appointments.map((appt) => renderOccupiedCard(appt, prof.professionalName))}
              </div>
            );
          })}

          {prof.offGridAppointments.length > 0 && (
            <div
              className={`space-y-1.5 rounded-lg border border-warning-200 bg-warning-50/40 p-2 ${
                isSingleDoctorLayout ? "md:col-span-2" : ""
              }`}
            >
              <p className="text-[11px] font-bold text-warning-900">
                Encaixes fora da grade ({prof.offGridAppointments.length})
              </p>
              {prof.offGridAppointments.map((appt) =>
                renderOccupiedCard(appt, prof.professionalName),
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Agenda da clínica" className="space-y-3.5">
      {/* Compact Single-Row Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented View Control */}
          <div
            role="tablist"
            aria-label="Modo de visualização da agenda"
            className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-primary-50/60 p-0.5"
          >
            {(
              [
                { id: "day", label: "Grade do Dia" },
                { id: "week", label: "Semana" },
                { id: "list", label: "Lista" },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(tab.id)}
                  className={`inline-flex h-8 items-center rounded-md px-2.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-primary-600 text-white shadow-2xs"
                      : "text-neutral-900 hover:bg-white/80"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Fast Date Navigation */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedDate((prev) => addDaysIso(prev, -dateStepDelta))}
              aria-label={viewMode === "week" ? "Semana anterior" : "Dia anterior"}
              className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-neutral-300 bg-white text-neutral-900 transition-colors hover:border-primary-600 hover:bg-primary-50"
            >
              <ChevronLeftIcon />
            </button>
            <label htmlFor="agenda-date-filter" className="sr-only">
              Data da agenda
            </label>
            <input
              id="agenda-date-filter"
              type="date"
              value={selectedDate}
              onChange={(event) => {
                if (event.target.value.length > 0) {
                  setSelectedDate(event.target.value);
                }
              }}
              className="h-9 rounded-lg border border-neutral-300 bg-white px-2 text-xs font-semibold tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
            />
            <button
              type="button"
              onClick={() => setSelectedDate((prev) => addDaysIso(prev, dateStepDelta))}
              aria-label={viewMode === "week" ? "Próxima semana" : "Próximo dia"}
              className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-neutral-300 bg-white text-neutral-900 transition-colors hover:border-primary-600 hover:bg-primary-50"
            >
              <ChevronRightIcon />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayIso)}
              disabled={isTodaySelected}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-primary-50 px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-100 disabled:cursor-default disabled:opacity-55"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(tomorrowIso)}
              disabled={isTomorrowSelected}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-50 disabled:cursor-default disabled:opacity-55"
            >
              Amanhã
            </button>
          </div>

          {/* Professional Filter */}
          <label htmlFor="agenda-professional-filter" className="sr-only">
            Filtrar por profissional
          </label>
          <select
            id="agenda-professional-filter"
            value={professionalFilter}
            onChange={(event) => setProfessionalFilter(event.target.value)}
            className="h-9 min-w-44 max-w-64 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
          >
            <option value="">Todos os profissionais</option>
            {catalog.professionals.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.displayName} ({prof.councilType} {prof.councilNumber})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openScheduleConfig()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-900 transition-colors hover:border-primary-600 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            <ClockSmallIcon />
            <span>Configurar Horários</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openQuickBookModal({
                date: selectedDate,
                isWalkIn: true,
                fromFreeSlot: false,
              })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1"
          >
            <PlusSmallIcon />
            <span>Encaixe</span>
          </button>
        </div>
      </div>

      {actionBanner !== null && (
        <div
          role={actionBanner.tone === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-medium ${
            actionBanner.tone === "success"
              ? "border-success-200 bg-success-50 text-success-900"
              : "border-danger-200 bg-danger-50 text-danger-800"
          }`}
        >
          <span>{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-xs font-semibold underline"
          >
            Fechar
          </button>
        </div>
      )}

      {loadError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800"
        >
          {loadError}
        </div>
      )}

      {/* MODE 1: GRADE DO DIA */}
      {viewMode === "day" && (
        <div className="space-y-3.5">
          {isLoading && dayGrid === null ? (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-12 text-center text-sm text-neutral-500 shadow-xs">
              Carregando grade do dia...
            </div>
          ) : dayGrid === null || dayGrid.professionals.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-12 text-center shadow-xs">
              <p className="text-sm font-semibold text-neutral-900">
                Nenhum profissional ativo encontrado para esta visualização.
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                Verifique o filtro selecionado ou configure os horários de atendimento.
              </p>
            </div>
          ) : (
            <>
              {workingProfessionals.length > 0 && (
                <div
                  className={
                    workingProfessionals.length === 1
                      ? "mx-auto max-w-4xl"
                      : "grid grid-cols-1 gap-3.5 lg:grid-cols-2 2xl:grid-cols-3"
                  }
                >
                  {workingProfessionals.map((prof) =>
                    renderDoctorDayColumn(prof, workingProfessionals.length === 1),
                  )}
                </div>
              )}

              {/* Compact collapsed bars for doctors who do not work today or are blocked */}
              {offDutyProfessionals.length > 0 && (
                <div className="space-y-2">
                  {offDutyProfessionals.map((prof) => {
                    const isBlocked =
                      prof.blockedReason !== undefined &&
                      prof.blockedReason !== null &&
                      prof.blockedReason.length > 0;

                    return (
                      <div
                        key={prof.professionalId}
                        className={`rounded-xl border px-3.5 py-2.5 ${
                          isBlocked
                            ? "border-warning-200 bg-warning-50/70"
                            : "border-neutral-200 bg-neutral-50/80"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-neutral-900">
                              {prof.professionalName}
                            </span>
                            {prof.defaultSpecialtyName !== null && (
                              <span className="text-xs text-neutral-500">
                                • {prof.defaultSpecialtyName}
                              </span>
                            )}
                            {isBlocked ? (
                              <span className="inline-flex items-center rounded-full border border-warning-300 bg-warning-100/80 px-2.5 py-0.5 text-[11px] font-semibold text-warning-950">
                                Bloqueado • {prof.blockedReason}
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-600">
                                {prof.hasConfiguredSchedule
                                  ? "Não atende neste dia"
                                  : "Agenda não configurada"}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openScheduleConfig(prof.professionalId)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-50"
                            >
                              <ClockSmallIcon />
                              <span>Horários</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openQuickBookModal({
                                  professionalId: prof.professionalId,
                                  specialtyId: prof.defaultSpecialtyId,
                                  roomId: prof.defaultRoomId,
                                  date: selectedDate,
                                  isWalkIn: true,
                                  fromFreeSlot: false,
                                })
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-600 hover:text-white"
                            >
                              <PlusSmallIcon />
                              <span>Encaixe</span>
                            </button>
                          </div>
                        </div>

                        {prof.offGridAppointments.length > 0 && (
                          <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-neutral-200 pt-2.5 md:grid-cols-2">
                            {prof.offGridAppointments.map((appt) =>
                              renderOccupiedCard(appt, prof.professionalName),
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MODE 2: SEMANA (MON–SAT 6-DAY OVERVIEW) */}
      {viewMode === "week" && (
        <div className="space-y-3">
          {weekOccupancy !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-xs font-semibold tabular-nums text-neutral-900">
                Semana de {formatIsoDateToBr(weekOccupancy.weekStart)} a{" "}
                {formatIsoDateToBr(weekOccupancy.weekEnd)}
              </p>
              <p className="text-xs text-neutral-500">
                Clique em qualquer profissional para abrir a grade daquele dia.
              </p>
            </div>
          )}

          {isLoading && weekOccupancy === null ? (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-12 text-center text-sm text-neutral-500 shadow-xs">
              Carregando visão semanal...
            </div>
          ) : weekOccupancy === null || weekOccupancy.days.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-12 text-center text-sm text-neutral-500 shadow-xs">
              Nenhum dado disponível para esta semana.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {weekOccupancy.days.map((day) => {
                const isDayToday = day.date === todayIso;
                return (
                  <div
                    key={day.date}
                    className={`flex flex-col overflow-hidden rounded-xl border bg-white shadow-xs ${
                      isDayToday
                        ? "border-primary-600 ring-1 ring-primary-600/25"
                        : "border-neutral-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(day.date);
                        setViewMode("day");
                      }}
                      className={`flex items-center justify-between border-b px-3 py-2 text-left transition-colors ${
                        isDayToday
                          ? "border-primary-300 bg-primary-50 text-primary-700"
                          : "border-neutral-100 bg-neutral-50/70 text-neutral-900 hover:bg-primary-50/50"
                      }`}
                    >
                      <span className="text-xs font-bold tabular-nums">{day.label}</span>
                      {isDayToday && (
                        <span className="rounded-full bg-primary-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          Hoje
                        </span>
                      )}
                    </button>

                    <div className="flex-1 space-y-1.5 p-2">
                      {day.professionals.map((prof) => {
                        const isBlocked =
                          prof.blockedReason !== undefined &&
                          prof.blockedReason !== null &&
                          prof.blockedReason.length > 0;
                        const noSchedule = !prof.worksToday || prof.totalSlots === 0;
                        const isFull = !noSchedule && prof.freeSlots === 0;
                        const isCompletelyFree = !noSchedule && prof.bookedSlots === 0;
                        const pct =
                          prof.totalSlots > 0
                            ? Math.min(100, Math.round((prof.bookedSlots / prof.totalSlots) * 100))
                            : 0;

                        return (
                          <button
                            key={prof.professionalId}
                            type="button"
                            title={isBlocked ? `Bloqueado: ${prof.blockedReason}` : undefined}
                            onClick={() => {
                              setSelectedDate(day.date);
                              setProfessionalFilter(prof.professionalId);
                              setViewMode("day");
                            }}
                            className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 ${
                              isBlocked
                                ? "border-warning-200 bg-warning-50/70 text-warning-900 hover:border-warning-400"
                                : noSchedule
                                  ? "border-neutral-200/80 bg-neutral-50/70 text-neutral-500 hover:border-neutral-300"
                                  : isFull
                                    ? "border-warning-200 bg-warning-50/60 hover:border-warning-400"
                                    : "border-neutral-200 bg-white hover:border-primary-600 hover:bg-primary-50/40"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-xs font-semibold text-neutral-900">
                                {prof.professionalName}
                              </span>
                            </div>

                            <div className="mt-1 flex items-center justify-between gap-1 text-[11px] font-semibold tabular-nums">
                              {isBlocked ? (
                                <span
                                  title={prof.blockedReason ?? undefined}
                                  className="inline-flex max-w-full items-center truncate rounded-full border border-warning-300 bg-warning-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-warning-950"
                                >
                                  Bloqueado
                                </span>
                              ) : noSchedule ? (
                                <span className="text-neutral-500">Sem agenda</span>
                              ) : isFull ? (
                                <>
                                  <span className="text-danger-700">Lotado</span>
                                  <span className="text-danger-700">
                                    {prof.bookedSlots}/{prof.totalSlots}
                                  </span>
                                </>
                              ) : isCompletelyFree ? (
                                <>
                                  <span className="text-success-700">Livre</span>
                                  <span className="text-neutral-500">0/{prof.totalSlots}</span>
                                </>
                              ) : (
                                <>
                                  <span className="text-primary-700">{prof.freeSlots} livres</span>
                                  <span className="text-neutral-900">
                                    {prof.bookedSlots}/{prof.totalSlots}
                                  </span>
                                </>
                              )}
                            </div>

                            {!noSchedule && !isBlocked && (
                              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-neutral-100">
                                <div
                                  className={`h-full rounded-full ${
                                    isFull
                                      ? "bg-danger-500"
                                      : pct >= 80
                                        ? "bg-warning-500"
                                        : isCompletelyFree
                                          ? "bg-success-500"
                                          : "bg-primary-600"
                                  }`}
                                  style={{ width: `${isCompletelyFree ? 6 : pct}%` }}
                                />
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODE 3: LISTA */}
      {viewMode === "list" && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs">
          {isLoading && appointments.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-neutral-500">
              Carregando agenda...
            </div>
          ) : appointments.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-medium text-neutral-700">
                Nenhum agendamento encontrado para esta data.
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                Use a &ldquo;Grade do Dia&rdquo; para clicar em um horário livre ou clique em
                &ldquo;+ Encaixe&rdquo;.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {appointments.map((appointment) => {
                const isScheduled = appointment.status === "SCHEDULED";
                const isConfirmed = appointment.status === "CONFIRMED";
                const selectedPriority: EncounterPriority =
                  priorityByAppointment[appointment.id] ?? "NORMAL";
                const isBusy = actionBusyId === appointment.id;

                return (
                  <article
                    key={appointment.id}
                    className="flex flex-col gap-2.5 px-4 py-2.5 transition-colors hover:bg-primary-50/35 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3.5">
                      <span className="inline-flex shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-primary-50/60 px-2.5 py-1 text-xs font-bold tabular-nums text-neutral-900">
                        {formatTimeBahia(appointment.scheduledStart)}–
                        {formatTimeBahia(appointment.scheduledEnd)}
                      </span>

                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-bold text-neutral-900">
                            {appointment.patientDisplayName}
                          </h3>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${APPOINTMENT_STATUS_STYLES[appointment.status]}`}
                          >
                            {APPOINTMENT_STATUS_LABELS[appointment.status]}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700">
                            {APPOINTMENT_TYPE_LABELS[appointment.appointmentType]}
                          </span>
                        </div>

                        <p className="truncate text-xs text-neutral-600">
                          <span className="font-medium text-neutral-800">
                            {appointment.professionalName}
                          </span>
                          {" • "}
                          <span>{appointment.specialtyName}</span>
                          {appointment.roomName !== null && (
                            <>
                              {" • "}
                              <span className="font-medium text-primary-700">
                                {appointment.roomName}
                              </span>
                            </>
                          )}
                        </p>

                        {appointment.notes !== null && appointment.notes.length > 0 && (
                          <p className="text-[11px] text-neutral-500">Obs.: {appointment.notes}</p>
                        )}
                        {appointment.cancellationReason !== null &&
                          appointment.cancellationReason.length > 0 && (
                            <p className="text-[11px] text-danger-700">
                              Motivo: {appointment.cancellationReason}
                            </p>
                          )}
                      </div>
                    </div>

                    {isScheduled && (
                      <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            void handleQuickStatusPatch(appointment, "CONFIRMED");
                          }}
                          className="inline-flex h-8 items-center justify-center rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-60"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || whatsappBusyId === appointment.id}
                          onClick={() => {
                            void handleOpenWhatsApp(appointment);
                          }}
                          title={`Enviar confirmação por WhatsApp para ${appointment.patientDisplayName}`}
                          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-success-200 bg-success-50 px-2.5 text-xs font-semibold text-success-800 transition-colors hover:bg-success-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-success-600 disabled:opacity-60"
                        >
                          <WhatsAppIcon />
                          <span>
                            {whatsappBusyId === appointment.id ? "Abrindo..." : "WhatsApp"}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openRescheduleModal(appointment)}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-neutral-200 bg-primary-50 px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-100 disabled:opacity-60"
                        >
                          Reagendar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            void handleQuickStatusPatch(appointment, "NO_SHOW");
                          }}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-warning-300 bg-white px-2.5 text-xs font-semibold text-warning-900 hover:bg-warning-50 disabled:opacity-60"
                        >
                          Faltou
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCancelModal(appointment)}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-danger-200 bg-white px-2.5 text-xs font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-60"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}

                    {isConfirmed && getDatePartBahia(appointment.scheduledStart) === todayIso && (
                      <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                        <label htmlFor={`priority-${appointment.id}`} className="sr-only">
                          Prioridade para check-in de {appointment.patientDisplayName}
                        </label>
                        <select
                          id={`priority-${appointment.id}`}
                          value={selectedPriority}
                          onChange={(event) => {
                            const next = event.target.value;
                            if ((ENCOUNTER_PRIORITIES as readonly string[]).includes(next)) {
                              setPriorityByAppointment((prev) => ({
                                ...prev,
                                [appointment.id]: next as EncounterPriority,
                              }));
                            }
                          }}
                          className="h-8 rounded-lg border border-neutral-300 bg-white px-2 text-xs font-semibold text-neutral-800 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                        >
                          {ENCOUNTER_PRIORITIES.map((priority) => (
                            <option key={priority} value={priority}>
                              {PRIORITY_LABELS[priority]}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            handleCheckIn(appointment);
                          }}
                          className="inline-flex h-8 items-center justify-center rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? "Enviando..." : "Check-in"}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy || whatsappBusyId === appointment.id}
                          onClick={() => {
                            void handleOpenWhatsApp(appointment);
                          }}
                          title={`Enviar confirmação por WhatsApp para ${appointment.patientDisplayName}`}
                          className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-success-200 bg-success-50 px-2.5 text-xs font-semibold text-success-800 transition-colors hover:bg-success-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-success-600 disabled:opacity-60"
                        >
                          <WhatsAppIcon />
                          <span>
                            {whatsappBusyId === appointment.id ? "Abrindo..." : "WhatsApp"}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openRescheduleModal(appointment)}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-neutral-200 bg-primary-50 px-2.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-100 disabled:opacity-60"
                        >
                          Reagendar
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            void handleQuickStatusPatch(appointment, "NO_SHOW");
                          }}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-warning-300 bg-white px-2.5 text-xs font-semibold text-warning-900 hover:bg-warning-50 disabled:opacity-60"
                        >
                          Faltou
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCancelModal(appointment)}
                          className="inline-flex h-8 items-center justify-center rounded-lg border border-danger-200 bg-white px-2.5 text-xs font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-60"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {checkIn.roomPicker}

      {/* Modal: Configurar Horários */}
      <ScheduleConfigModal
        isOpen={isScheduleModalOpen}
        catalog={catalog}
        initialProfessionalId={scheduleModalProfId}
        onClose={() => setIsScheduleModalOpen(false)}
        onSaved={(professionalName, customMessage) => {
          setActionBanner({
            tone: "success",
            text: customMessage ?? `Horários de ${professionalName} salvos com sucesso.`,
          });
          void fetchActiveView();
        }}
      />

      {/* Modal: Quick-Book / Novo Agendamento / Encaixe */}
      {isModalOpen && (
        <ModalDialog
          labelledBy="new-appointment-modal-title"
          onClose={() => setIsModalOpen(false)}
          busy={isSubmitting}
          className="max-w-2xl rounded-2xl border-neutral-200"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-neutral-200 bg-primary-50/70 px-5 py-3.5">
            <div>
              <h2 id="new-appointment-modal-title" className="text-base font-bold text-neutral-900">
                {isSlotPrefilled
                  ? "Agendamento Rápido"
                  : formState.isWalkIn
                    ? "Novo Encaixe"
                    : "Novo Agendamento"}
              </h2>
              <p className="text-xs text-neutral-600">
                {isSlotPrefilled && activeProf !== undefined
                  ? `${activeProf.displayName} • ${formatIsoDateToBr(formState.date)} • ${formState.startTime}–${formState.endTime}${activeRoom !== undefined ? ` • ${activeRoom.namePt}` : ""}`
                  : "Busque ou cadastre o paciente e confirme o horário."}
              </p>
            </div>
            <button
              data-dialog-dismiss
              type="button"
              onClick={() => setIsModalOpen(false)}
              disabled={isSubmitting}
              aria-label="Fechar modal"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-900/70 hover:bg-primary-50 hover:text-neutral-900"
            >
              <CloseIcon />
            </button>
          </div>

          <form
            onSubmit={(event) => {
              void handleCreateAppointment(event);
            }}
            className="space-y-4 p-5"
            noValidate
          >
            {submitError !== null && (
              <div
                role="alert"
                className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800"
              >
                {submitError}
              </div>
            )}

            {/* Patient Picker + Inline Quick Registration */}
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="appointment-patient-search"
                  className="text-sm font-semibold text-neutral-900"
                >
                  Paciente *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickPatientForm((prev) => !prev);
                    setQuickPatientError(null);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-primary-300 bg-primary-50 px-2.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100"
                >
                  <UserPlusSmallIcon />
                  <span>
                    {showQuickPatientForm ? "Voltar para busca" : "+ Cadastrar Paciente Rápido"}
                  </span>
                </button>
              </div>

              {showQuickPatientForm ? (
                <div className="space-y-3 rounded-xl border border-primary-300 bg-primary-50/35 p-3.5">
                  <p className="text-xs font-bold text-neutral-900">Cadastro rápido de paciente</p>

                  {quickPatientError !== null && (
                    <div
                      role="alert"
                      className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-800"
                    >
                      {quickPatientError}
                    </div>
                  )}

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="quick-patient-name"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        Nome completo *
                      </label>
                      <input
                        id="quick-patient-name"
                        type="text"
                        value={quickPatientForm.fullName}
                        onChange={(event) =>
                          setQuickPatientForm((prev) => ({
                            ...prev,
                            fullName: event.target.value,
                          }))
                        }
                        placeholder="Ex.: Maria Clara Souza"
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="quick-patient-cpf"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        CPF
                      </label>
                      <input
                        id="quick-patient-cpf"
                        type="text"
                        inputMode="numeric"
                        value={quickPatientForm.cpf}
                        onChange={(event) =>
                          setQuickPatientForm((prev) => ({
                            ...prev,
                            cpf: event.target.value,
                          }))
                        }
                        placeholder="000.000.000-00"
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="quick-patient-phone"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        Telefone (WhatsApp) *
                      </label>
                      <input
                        id="quick-patient-phone"
                        type="tel"
                        value={quickPatientForm.phone}
                        onChange={(event) =>
                          setQuickPatientForm((prev) => ({
                            ...prev,
                            phone: event.target.value,
                          }))
                        }
                        placeholder="(71) 99999-0000"
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="quick-patient-birth"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        Data de nascimento *
                      </label>
                      <input
                        id="quick-patient-birth"
                        type="date"
                        value={quickPatientForm.birthDate}
                        onChange={(event) =>
                          setQuickPatientForm((prev) => ({
                            ...prev,
                            birthDate: event.target.value,
                          }))
                        }
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="quick-patient-sex"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        Sexo *
                      </label>
                      <select
                        id="quick-patient-sex"
                        value={quickPatientForm.biologicalSex}
                        onChange={(event) => {
                          const next = event.target.value;
                          if ((BIOLOGICAL_SEXES as readonly string[]).includes(next)) {
                            setQuickPatientForm((prev) => ({
                              ...prev,
                              biologicalSex: next as BiologicalSex,
                            }));
                          }
                        }}
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      >
                        {BIOLOGICAL_SEXES.map((sex) => (
                          <option key={sex} value={sex}>
                            {BIOLOGICAL_SEX_LABELS[sex]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="quick-patient-mother"
                        className="mb-0.5 block text-xs font-semibold text-neutral-700"
                      >
                        Nome da mãe <span className="font-normal text-neutral-500">(opcional)</span>
                      </label>
                      <input
                        id="quick-patient-mother"
                        type="text"
                        value={quickPatientForm.motherName}
                        onChange={(event) =>
                          setQuickPatientForm((prev) => ({
                            ...prev,
                            motherName: event.target.value,
                          }))
                        }
                        placeholder="Se não souber agora, pode deixar em branco"
                        className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    </div>

                    {quickPatientForm.birthDate.length > 0 &&
                      isMinorDateIso(quickPatientForm.birthDate, todayIso) && (
                        <>
                          <div>
                            <label
                              htmlFor="quick-patient-guardian"
                              className="mb-0.5 block text-xs font-semibold text-neutral-700"
                            >
                              Responsável legal *
                            </label>
                            <input
                              id="quick-patient-guardian"
                              type="text"
                              value={quickPatientForm.guardianName}
                              onChange={(event) =>
                                setQuickPatientForm((prev) => ({
                                  ...prev,
                                  guardianName: event.target.value,
                                }))
                              }
                              placeholder="Nome do responsável"
                              className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="quick-patient-guardian-rel"
                              className="mb-0.5 block text-xs font-semibold text-neutral-700"
                            >
                              Vínculo *
                            </label>
                            <input
                              id="quick-patient-guardian-rel"
                              type="text"
                              value={quickPatientForm.guardianRelationship}
                              onChange={(event) =>
                                setQuickPatientForm((prev) => ({
                                  ...prev,
                                  guardianRelationship: event.target.value,
                                }))
                              }
                              placeholder="Ex.: Mãe, Pai"
                              className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                            />
                          </div>
                        </>
                      )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isCreatingQuickPatient}
                      onClick={() => setShowQuickPatientForm(false)}
                      className="inline-flex h-8 items-center rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={isCreatingQuickPatient}
                      onClick={() => {
                        void handleCreateQuickPatient();
                      }}
                      className="inline-flex h-8 items-center rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700 disabled:opacity-60"
                    >
                      {isCreatingQuickPatient ? "Cadastrando..." : "Salvar e Selecionar Paciente"}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <input
                    ref={patientSearchInputRef}
                    id="appointment-patient-search"
                    type="search"
                    value={patientSearchTerm}
                    onChange={(event) => setPatientSearchTerm(event.target.value)}
                    placeholder="Digite nome, nome social, CPF ou telefone para buscar..."
                    className="block h-10 w-full rounded-lg border border-neutral-300 px-3 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                  />

                  {selectedPatientLabel.length > 0 && (
                    <p className="mt-1.5 text-xs font-semibold text-primary-700">
                      Paciente selecionado: {selectedPatientLabel}
                    </p>
                  )}

                  <div className="mt-2 max-h-36 divide-y divide-neutral-200 overflow-y-auto rounded-lg border border-neutral-200 bg-neutral-50/70">
                    {isSearchingPatients ? (
                      <p className="px-3 py-2 text-xs text-neutral-500">Buscando pacientes...</p>
                    ) : patientResults.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-neutral-500">
                        Nenhum paciente encontrado. Clique em &ldquo;+ Cadastrar Paciente
                        Rápido&rdquo; acima.
                      </p>
                    ) : (
                      patientResults.map((patient) => {
                        const label = getPatientDisplayName(patient);
                        const isSelected = formState.patientId === patient.id;
                        return (
                          <button
                            key={patient.id}
                            type="button"
                            onClick={() => {
                              setFormState((prev) => ({
                                ...prev,
                                patientId: patient.id,
                              }));
                              setSelectedPatientLabel(label);
                            }}
                            className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                              isSelected
                                ? "bg-primary-50 font-semibold text-neutral-900"
                                : "text-neutral-700 hover:bg-white"
                            }`}
                          >
                            <span>{label}</span>
                            <span className="tabular-nums text-neutral-500">
                              {patient.cpf ?? patient.phone}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="appointment-professional"
                  className="mb-1 block text-xs font-semibold text-neutral-800"
                >
                  Profissional *
                </label>
                <select
                  id="appointment-professional"
                  value={formState.professionalId}
                  onChange={(event) => handleProfessionalChange(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                >
                  {catalog.professionals.map((prof) => (
                    <option key={prof.id} value={prof.id}>
                      {prof.displayName} ({prof.councilType} {prof.councilNumber})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="appointment-specialty"
                  className="mb-1 block text-xs font-semibold text-neutral-800"
                >
                  Especialidade *
                </label>
                <select
                  id="appointment-specialty"
                  value={formState.specialtyId}
                  onChange={(event) => handleSpecialtyChange(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                >
                  {availableSpecialties.map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.namePt} ({spec.defaultDurationMin} min)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="appointment-room"
                  className="mb-1 block text-xs font-semibold text-neutral-800"
                >
                  Consultório / Sala
                </label>
                <select
                  id="appointment-room"
                  value={formState.roomId}
                  onChange={(event) =>
                    setFormState((prev) => ({ ...prev, roomId: event.target.value }))
                  }
                  className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                >
                  <option value="">Padrão do profissional</option>
                  {catalog.rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.namePt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="appointment-type"
                  className="mb-1 block text-xs font-semibold text-neutral-800"
                >
                  Tipo de Atendimento
                </label>
                <select
                  id="appointment-type"
                  value={formState.isWalkIn ? "WALK_IN" : formState.appointmentType}
                  onChange={(event) => {
                    const next = event.target.value;
                    if ((APPOINTMENT_TYPES as readonly string[]).includes(next)) {
                      const typed = next as AppointmentType;
                      setFormState((prev) => ({
                        ...prev,
                        appointmentType: typed,
                        isWalkIn: typed === "WALK_IN",
                        allowOverlap: typed === "WALK_IN" ? true : prev.allowOverlap,
                      }));
                    }
                  }}
                  className="block h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                >
                  {APPOINTMENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {APPOINTMENT_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="appointment-date"
                  className="mb-1 block text-xs font-semibold text-neutral-800"
                >
                  Data *
                </label>
                <input
                  id="appointment-date"
                  type="date"
                  required
                  value={formState.date}
                  onChange={(event) =>
                    setFormState((prev) => ({ ...prev, date: event.target.value }))
                  }
                  className="block h-9 w-full rounded-lg border border-neutral-300 px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="appointment-start"
                    className="mb-1 block text-xs font-semibold text-neutral-800"
                  >
                    Início *
                  </label>
                  <input
                    id="appointment-start"
                    type="time"
                    required
                    value={formState.startTime}
                    onChange={(event) => handleStartTimeChange(event.target.value)}
                    className="block h-9 w-full rounded-lg border border-neutral-300 px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                  />
                </div>
                <div>
                  <label
                    htmlFor="appointment-end"
                    className="mb-1 block text-xs font-semibold text-neutral-800"
                  >
                    Término *
                  </label>
                  <input
                    id="appointment-end"
                    type="time"
                    required
                    value={formState.endTime}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, endTime: event.target.value }))
                    }
                    className="block h-9 w-full rounded-lg border border-neutral-300 px-2.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-warning-200 bg-warning-50/70 px-3.5 py-2 text-xs text-warning-950">
              <input
                type="checkbox"
                checked={formState.isWalkIn || formState.allowOverlap}
                onChange={(event) =>
                  setFormState((prev) => ({
                    ...prev,
                    isWalkIn: event.target.checked,
                    allowOverlap: event.target.checked,
                    appointmentType: event.target.checked
                      ? "WALK_IN"
                      : prev.appointmentType === "WALK_IN"
                        ? "FIRST_VISIT"
                        : prev.appointmentType,
                  }))
                }
                className="h-4 w-4 rounded border-warning-400 text-primary-700 focus:ring-primary-600"
              />
              <span>
                <strong>Encaixe</strong> (permitir sobreposição de horário na agenda)
              </span>
            </label>

            <div>
              <label
                htmlFor="appointment-notes"
                className="mb-1 block text-xs font-semibold text-neutral-800"
              >
                Observações administrativas{" "}
                <span className="font-normal text-neutral-500">(opcional)</span>
              </label>
              <textarea
                id="appointment-notes"
                rows={2}
                value={formState.notes}
                onChange={(event) =>
                  setFormState((prev) => ({ ...prev, notes: event.target.value }))
                }
                placeholder="Ex.: Paciente traz exames anteriores de alergologia..."
                className="block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-neutral-200 pt-4">
              <button
                data-dialog-dismiss
                type="button"
                onClick={() => setIsModalOpen(false)}
                disabled={isSubmitting}
                className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-primary-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex h-9 items-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white shadow-xs hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? "Agendando..." : "Confirmar Agendamento"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Modal: Reagendar Agendamento */}
      {rescheduleDraft !== null && (
        <ModalDialog
          labelledBy="reschedule-modal-title"
          onClose={() => setRescheduleDraft(null)}
          busy={isRescheduling}
          className="max-w-md rounded-2xl border-neutral-200"
        >
          <div className="flex items-center justify-between border-b border-neutral-200 bg-primary-50/60 px-5 py-3.5">
            <div>
              <h2 id="reschedule-modal-title" className="text-base font-bold text-neutral-900">
                Reagendar Atendimento
              </h2>
              <p className="text-xs text-neutral-600">{rescheduleDraft.patientDisplayName}</p>
            </div>
            <button
              data-dialog-dismiss
              type="button"
              onClick={() => setRescheduleDraft(null)}
              disabled={isRescheduling}
              aria-label="Fechar modal de reagendamento"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-900/70 hover:bg-primary-50 hover:text-neutral-900"
            >
              <CloseIcon />
            </button>
          </div>

          <form
            onSubmit={(event) => {
              void handleRescheduleSubmit(event);
            }}
            className="space-y-3.5 p-5"
          >
            {rescheduleError !== null && (
              <div
                role="alert"
                className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800"
              >
                {rescheduleError}
              </div>
            )}

            <div>
              <label
                htmlFor="reschedule-date"
                className="mb-1 block text-xs font-semibold text-neutral-700"
              >
                Nova Data *
              </label>
              <input
                id="reschedule-date"
                type="date"
                required
                value={rescheduleDraft.date}
                onChange={(event) =>
                  setRescheduleDraft((prev) =>
                    prev === null ? null : { ...prev, date: event.target.value },
                  )
                }
                className="block h-10 w-full rounded-lg border border-neutral-300 px-3 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="reschedule-start"
                  className="mb-1 block text-xs font-semibold text-neutral-700"
                >
                  Início *
                </label>
                <input
                  id="reschedule-start"
                  type="time"
                  required
                  value={rescheduleDraft.startTime}
                  onChange={(event) =>
                    setRescheduleDraft((prev) =>
                      prev === null ? null : { ...prev, startTime: event.target.value },
                    )
                  }
                  className="block h-10 w-full rounded-lg border border-neutral-300 px-3 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                />
              </div>
              <div>
                <label
                  htmlFor="reschedule-end"
                  className="mb-1 block text-xs font-semibold text-neutral-700"
                >
                  Término *
                </label>
                <input
                  id="reschedule-end"
                  type="time"
                  required
                  value={rescheduleDraft.endTime}
                  onChange={(event) =>
                    setRescheduleDraft((prev) =>
                      prev === null ? null : { ...prev, endTime: event.target.value },
                    )
                  }
                  className="block h-10 w-full rounded-lg border border-neutral-300 px-3 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="reschedule-professional"
                className="mb-1 block text-xs font-semibold text-neutral-700"
              >
                Profissional *
              </label>
              <select
                id="reschedule-professional"
                value={rescheduleDraft.professionalId}
                onChange={(event) => {
                  const nextProfId = event.target.value;
                  const prof = catalog.professionals.find((p) => p.id === nextProfId);
                  setRescheduleDraft((prev) =>
                    prev === null
                      ? null
                      : {
                          ...prev,
                          professionalId: nextProfId,
                          roomId: prof?.defaultRoomId ?? prev.roomId,
                        },
                  );
                }}
                className="block h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              >
                {catalog.professionals.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="reschedule-room"
                className="mb-1 block text-xs font-semibold text-neutral-700"
              >
                Consultório / Sala
              </label>
              <select
                id="reschedule-room"
                value={rescheduleDraft.roomId}
                onChange={(event) =>
                  setRescheduleDraft((prev) =>
                    prev === null ? null : { ...prev, roomId: event.target.value },
                  )
                }
                className="block h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              >
                <option value="">Padrão do profissional</option>
                {catalog.rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.namePt}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-neutral-200 pt-3.5">
              <button
                data-dialog-dismiss
                type="button"
                onClick={() => setRescheduleDraft(null)}
                disabled={isRescheduling}
                className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-white px-3.5 text-sm font-semibold text-neutral-900 hover:bg-primary-50"
              >
                Fechar
              </button>
              <button
                type="submit"
                disabled={isRescheduling}
                className="inline-flex h-9 items-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white shadow-xs hover:bg-primary-700 disabled:opacity-60"
              >
                {isRescheduling ? "Salvando..." : "Salvar Reagendamento"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Modal: Cancelar Agendamento */}
      {cancelDraft !== null && (
        <ModalDialog
          labelledBy="cancel-modal-title"
          onClose={() => setCancelDraft(null)}
          busy={isCancelling}
          className="max-w-md rounded-2xl border-neutral-200"
        >
          <div className="flex items-center justify-between border-b border-neutral-200 bg-danger-50/70 px-5 py-3.5">
            <div>
              <h2 id="cancel-modal-title" className="text-base font-bold text-neutral-900">
                Cancelar Agendamento
              </h2>
              <p className="text-xs text-neutral-600">{cancelDraft.patientDisplayName}</p>
            </div>
            <button
              data-dialog-dismiss
              type="button"
              onClick={() => setCancelDraft(null)}
              disabled={isCancelling}
              aria-label="Fechar modal de cancelamento"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-900/70 hover:bg-danger-100/60 hover:text-neutral-900"
            >
              <CloseIcon />
            </button>
          </div>

          <form
            onSubmit={(event) => {
              void handleCancelSubmit(event);
            }}
            className="space-y-3.5 p-5"
          >
            {cancelError !== null && (
              <div
                role="alert"
                className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm font-medium text-danger-800"
              >
                {cancelError}
              </div>
            )}

            <div>
              <label
                htmlFor="cancel-reason"
                className="mb-1 block text-xs font-semibold text-neutral-700"
              >
                Motivo do cancelamento{" "}
                <span className="font-normal text-neutral-500">(opcional)</span>
              </label>
              <textarea
                id="cancel-reason"
                rows={3}
                value={cancelDraft.reason}
                onChange={(event) =>
                  setCancelDraft((prev) =>
                    prev === null ? null : { ...prev, reason: event.target.value },
                  )
                }
                placeholder="Ex.: Paciente solicitou cancelamento por telefone..."
                className="block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-neutral-200 pt-3.5">
              <button
                data-dialog-dismiss
                type="button"
                onClick={() => setCancelDraft(null)}
                disabled={isCancelling}
                className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-white px-3.5 text-sm font-semibold text-neutral-900 hover:bg-primary-50"
              >
                Voltar
              </button>
              <button
                type="submit"
                disabled={isCancelling}
                className="inline-flex h-9 items-center rounded-lg bg-danger-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-danger-800 disabled:opacity-60"
              >
                {isCancelling ? "Cancelando..." : "Confirmar Cancelamento"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </section>
  );
}
