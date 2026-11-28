"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { APPOINTMENT_TYPES, ENCOUNTER_PRIORITIES } from "@/db/schema/enums";
import type { AppointmentType, EncounterPriority } from "@/db/schema/enums";
import { stripNonDigits } from "@/lib/validators/br";
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_STATUS_STYLES,
  APPOINTMENT_TYPE_LABELS,
  appointmentsListResponseSchema,
  BAHIA_UTC_OFFSET,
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
import type {
  AppointmentListItemDto,
  ClinicCatalogDto,
  PatientListItemDto,
} from "./types";

export interface AgendaPanelProps {
  readonly catalog: ClinicCatalogDto;
  readonly onCheckedIn?: () => void;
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

function buildWhatsAppBrazilDigits(rawPhone: string): string {
  const digits = stripNonDigits(rawPhone);
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function WhatsAppIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function CloseIcon() {
  return (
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
  );
}

export function AgendaPanel({ catalog, onCheckedIn }: AgendaPanelProps) {
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayBahiaIso());
  const [professionalFilter, setProfessionalFilter] = useState<string>("");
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

  // Modal state for Novo Agendamento / Encaixe
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [patientSearchTerm, setPatientSearchTerm] = useState("");
  const [patientResults, setPatientResults] = useState<PatientListItemDto[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [selectedPatientLabel, setSelectedPatientLabel] = useState<string>("");
  const [formState, setFormState] = useState<NewAppointmentFormState>(() => {
    const firstProf = catalog.professionals[0];
    const firstSpecId =
      firstProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "";
    const firstSpec = catalog.specialties.find((spec) => spec.id === firstSpecId);
    const defaultDuration = firstSpec?.defaultDurationMin ?? 30;
    return {
      patientId: "",
      professionalId: firstProf?.id ?? "",
      specialtyId: firstSpecId,
      roomId: firstProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "",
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

  const fetchAppointments = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ date: selectedDate });
      if (professionalFilter.length > 0) {
        params.set("professionalId", professionalFilter);
      }

      const response = await fetch(`/api/v1/appointments?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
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
      setLoadError("Erro de conexão ao buscar agendamentos.");
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate, professionalFilter]);

  useEffect(() => {
    void fetchAppointments();
  }, [fetchAppointments]);

  useEffect(() => {
    if (!isModalOpen) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        setIsSearchingPatients(true);
        try {
          const params = new URLSearchParams({ limit: "10" });
          if (patientSearchTerm.trim().length > 0) {
            params.set("q", patientSearchTerm.trim());
          }
          const response = await fetch(`/api/v1/patients?${params.toString()}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) {
            return;
          }
          const rawBody: unknown = await response.json();
          const parsed = patientsListResponseSchema.safeParse(rawBody);
          if (parsed.success) {
            setPatientResults(parsed.data.data);
          }
        } catch {
          // Keep previous results on transient network error
        } finally {
          setIsSearchingPatients(false);
        }
      })();
    }, 220);

    return () => clearTimeout(timer);
  }, [isModalOpen, patientSearchTerm]);

  function openNewAppointmentModal(): void {
    const defaultProf =
      catalog.professionals.find((prof) => prof.id === professionalFilter) ??
      catalog.professionals[0];
    const defaultSpecId =
      defaultProf?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "";
    const defaultSpec = catalog.specialties.find((spec) => spec.id === defaultSpecId);
    const duration = defaultSpec?.defaultDurationMin ?? 30;

    setPatientSearchTerm("");
    setSelectedPatientLabel("");
    setSubmitError(null);
    setFormState({
      patientId: "",
      professionalId: defaultProf?.id ?? "",
      specialtyId: defaultSpecId,
      roomId: defaultProf?.defaultRoomId ?? catalog.rooms[0]?.id ?? "",
      date: selectedDate,
      startTime: "09:00",
      endTime: addMinutesToTime("09:00", duration),
      appointmentType: "FIRST_VISIT",
      isWalkIn: false,
      allowOverlap: false,
      notes: "",
    });
    setIsModalOpen(true);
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

  async function handleCreateAppointment(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setSubmitError(null);

    if (formState.patientId.length === 0) {
      setSubmitError("Selecione um paciente para agendar.");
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

      const response = await fetch("/api/v1/appointments", {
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
        text: `Agendamento criado para ${selectedPatientLabel || "o paciente"} às ${formState.startTime}.`,
      });
      await fetchAppointments();
    } catch {
      setSubmitError("Erro de conexão ao salvar agendamento.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleQuickStatusPatch(
    appointment: AppointmentListItemDto,
    targetStatus: "CONFIRMED" | "NO_SHOW",
  ): Promise<void> {
    if (busyAppointmentId !== null) {
      return;
    }
    setActionBanner(null);
    setBusyAppointmentId(appointment.id);

    try {
      const response = await fetch(`/api/v1/appointments/${appointment.id}`, {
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
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível atualizar o agendamento.",
        );
        setActionBanner({ tone: "error", text: parsedErr.message });
        if (response.status === 409) {
          await fetchAppointments();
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
      await fetchAppointments();
    } catch {
      setActionBanner({
        tone: "error",
        text: "Erro de conexão ao atualizar o agendamento.",
      });
    } finally {
      setBusyAppointmentId(null);
    }
  }

  function openRescheduleModal(appointment: AppointmentListItemDto): void {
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

  async function handleRescheduleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (rescheduleDraft === null || isRescheduling) {
      return;
    }
    setRescheduleError(null);
    setIsRescheduling(true);

    try {
      const scheduledStart = `${rescheduleDraft.date}T${rescheduleDraft.startTime}:00${BAHIA_UTC_OFFSET}`;
      const scheduledEnd = `${rescheduleDraft.date}T${rescheduleDraft.endTime}:00${BAHIA_UTC_OFFSET}`;

      const response = await fetch(
        `/api/v1/appointments/${rescheduleDraft.appointmentId}`,
        {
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
        },
      );

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível reagendar o atendimento.",
        );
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
      await fetchAppointments();
    } catch {
      setRescheduleError("Erro de conexão ao reagendar o atendimento.");
    } finally {
      setIsRescheduling(false);
    }
  }

  function openCancelModal(appointment: AppointmentListItemDto): void {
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
      const response = await fetch(
        `/api/v1/appointments/${cancelDraft.appointmentId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            status: "CANCELLED",
            cancellationReason: trimmedReason.length > 0 ? trimmedReason : null,
            version: cancelDraft.version,
          }),
        },
      );

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível cancelar o agendamento.",
        );
        setCancelError(parsedErr.message);
        return;
      }

      const patientName = cancelDraft.patientDisplayName;
      setCancelDraft(null);
      setActionBanner({
        tone: "success",
        text: `Agendamento de ${patientName} cancelado.`,
      });
      await fetchAppointments();
    } catch {
      setCancelError("Erro de conexão ao cancelar o agendamento.");
    } finally {
      setIsCancelling(false);
    }
  }

  async function handleOpenWhatsApp(appointment: AppointmentListItemDto): Promise<void> {
    if (whatsappBusyId !== null) {
      return;
    }

    setWhatsappBusyId(appointment.id);
    try {
      let phone = patientPhoneCacheRef.current[appointment.patientId] ?? "";

      if (phone.length === 0) {
        const response = await fetch(`/api/v1/patients/${appointment.patientId}`, {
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
      const message = `Olá, ${appointment.patientDisplayName}! Confirmamos sua consulta na Clínica Chang em ${dateBr} às ${timeBr} com ${appointment.professionalName}?`;
      const waDigits = buildWhatsAppBrazilDigits(phone);
      const waUrl =
        waDigits.length >= 10
          ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
          : `https://wa.me/?text=${encodeURIComponent(message)}`;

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

  async function handleCheckIn(appointment: AppointmentListItemDto): Promise<void> {
    if (busyAppointmentId !== null) {
      return;
    }
    setActionBanner(null);
    setBusyAppointmentId(appointment.id);

    const priorityLevel: EncounterPriority =
      priorityByAppointment[appointment.id] ?? "NORMAL";

    try {
      const fallbackRoomId =
        appointment.roomId ??
        catalog.professionals.find((prof) => prof.id === appointment.professionalId)
          ?.defaultRoomId ??
        catalog.rooms[0]?.id;

      const body: Record<string, unknown> = {
        appointmentId: appointment.id,
        priorityLevel,
      };
      if (fallbackRoomId !== undefined && fallbackRoomId !== null) {
        body.roomId = fallbackRoomId;
      }

      const response = await fetch("/api/v1/encounters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível realizar o check-in.");
        setActionBanner({ tone: "error", text: parsedErr.message });
        if (response.status === 409) {
          await fetchAppointments();
        }
        return;
      }

      setActionBanner({
        tone: "success",
        text: `Check-in realizado! ${appointment.patientDisplayName} foi encaminhado(a) para a Sala de Espera (${PRIORITY_LABELS[priorityLevel]}).`,
      });
      await fetchAppointments();
      onCheckedIn?.();
    } catch {
      setActionBanner({
        tone: "error",
        text: "Erro de conexão ao realizar check-in.",
      });
    } finally {
      setBusyAppointmentId(null);
    }
  }

  const todayIso = getTodayBahiaIso();
  const isTodaySelected = selectedDate === todayIso;

  const activeProf = catalog.professionals.find(
    (prof) => prof.id === formState.professionalId,
  );
  const availableSpecialties =
    activeProf !== undefined && activeProf.specialtyIds.length > 0
      ? catalog.specialties.filter((spec) => activeProf.specialtyIds.includes(spec.id))
      : catalog.specialties;

  return (
    <section aria-label="Agenda do dia" className="space-y-3.5">
      {/* Single inline toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#C3E7EC] bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="agenda-date-filter" className="sr-only">
            Data da agenda
          </label>
          <input
            id="agenda-date-filter"
            type="date"
            value={selectedDate}
            onChange={(event) => setSelectedDate(event.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
          />

          <button
            type="button"
            onClick={() => setSelectedDate(todayIso)}
            disabled={isTodaySelected}
            className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-3 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] disabled:cursor-default disabled:opacity-55"
          >
            Hoje
          </button>

          <label htmlFor="agenda-professional-filter" className="sr-only">
            Filtrar por profissional
          </label>
          <select
            id="agenda-professional-filter"
            value={professionalFilter}
            onChange={(event) => setProfessionalFilter(event.target.value)}
            className="h-9 min-w-48 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
          >
            <option value="">Todos os profissionais</option>
            {catalog.professionals.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.displayName} ({prof.councilType} {prof.councilNumber})
              </option>
            ))}
          </select>

          <span className="inline-flex h-9 items-center rounded-lg bg-[#E6F6F8]/70 px-2.5 text-xs font-semibold tabular-nums text-[#1E7A84]">
            {appointments.length}{" "}
            {appointments.length === 1 ? "agendamento" : "agendamentos"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void fetchAppointments();
            }}
            className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            Atualizar
          </button>

          <button
            type="button"
            onClick={openNewAppointmentModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
          >
            <span aria-hidden="true">+</span>
            <span>Novo Agendamento</span>
          </button>
        </div>
      </div>

      {actionBanner !== null && (
        <div
          role={actionBanner.tone === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-medium ${
            actionBanner.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-800"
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
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
        >
          {loadError}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-xs">
        {isLoading && appointments.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-500">
            Carregando agenda...
          </div>
        ) : appointments.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              Nenhum agendamento encontrado para esta data.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Clique em &ldquo;Novo Agendamento&rdquo; para incluir um atendimento na grade.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {appointments.map((appointment) => {
              const isScheduled = appointment.status === "SCHEDULED";
              const isConfirmed = appointment.status === "CONFIRMED";
              const selectedPriority: EncounterPriority =
                priorityByAppointment[appointment.id] ?? "NORMAL";
              const isBusy = busyAppointmentId === appointment.id;

              return (
                <article
                  key={appointment.id}
                  className="flex flex-col gap-2.5 px-4 py-2.5 transition-colors hover:bg-[#E6F6F8]/35 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3.5">
                    <span className="inline-flex shrink-0 items-center justify-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/60 px-2.5 py-1 text-xs font-bold tabular-nums text-[#263547]">
                      {formatTimeBahia(appointment.scheduledStart)}–
                      {formatTimeBahia(appointment.scheduledEnd)}
                    </span>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-sm font-bold text-[#263547]">
                          {appointment.patientDisplayName}
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${APPOINTMENT_STATUS_STYLES[appointment.status]}`}
                        >
                          {APPOINTMENT_STATUS_LABELS[appointment.status]}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {APPOINTMENT_TYPE_LABELS[appointment.appointmentType]}
                        </span>
                      </div>

                      <p className="truncate text-xs text-slate-600">
                        <span className="font-medium text-slate-800">
                          {appointment.professionalName}
                        </span>
                        {" • "}
                        <span>{appointment.specialtyName}</span>
                        {appointment.roomName !== null && (
                          <>
                            {" • "}
                            <span className="font-medium text-[#1E7A84]">
                              {appointment.roomName}
                            </span>
                          </>
                        )}
                      </p>

                      {appointment.notes !== null && appointment.notes.length > 0 && (
                        <p className="text-[11px] text-slate-500">
                          Obs.: {appointment.notes}
                        </p>
                      )}
                      {appointment.cancellationReason !== null &&
                        appointment.cancellationReason.length > 0 && (
                          <p className="text-[11px] text-red-700">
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
                        className="inline-flex h-8 items-center justify-center rounded-lg bg-[#263547] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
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
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-60"
                      >
                        <WhatsAppIcon />
                        <span>{whatsappBusyId === appointment.id ? "Abrindo..." : "WhatsApp"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openRescheduleModal(appointment)}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] disabled:opacity-60"
                      >
                        Reagendar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleQuickStatusPatch(appointment, "NO_SHOW");
                        }}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-60"
                      >
                        Faltou
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openCancelModal(appointment)}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}

                  {isConfirmed && (
                    <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                      <label
                        htmlFor={`priority-${appointment.id}`}
                        className="sr-only"
                      >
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
                        className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                          void handleCheckIn(appointment);
                        }}
                        className="inline-flex h-8 items-center justify-center rounded-lg bg-[#263547] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-60"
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
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-60"
                      >
                        <WhatsAppIcon />
                        <span>{whatsappBusyId === appointment.id ? "Abrindo..." : "WhatsApp"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openRescheduleModal(appointment)}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] disabled:opacity-60"
                      >
                        Reagendar
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleQuickStatusPatch(appointment, "NO_SHOW");
                        }}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-60"
                      >
                        Faltou
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openCancelModal(appointment)}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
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

      {/* Modal: Novo Agendamento */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-appointment-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3.5">
              <div>
                <h2
                  id="new-appointment-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  Novo Agendamento / Encaixe
                </h2>
                <p className="text-xs text-slate-600">
                  Busque o paciente e defina profissional, horário e sala.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                disabled={isSubmitting}
                aria-label="Fechar modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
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
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {submitError}
                </div>
              )}

              <div>
                <label
                  htmlFor="appointment-patient-search"
                  className="mb-1 block text-sm font-semibold text-slate-800"
                >
                  Paciente *
                </label>
                <input
                  id="appointment-patient-search"
                  type="search"
                  value={patientSearchTerm}
                  onChange={(event) => setPatientSearchTerm(event.target.value)}
                  placeholder="Digite nome, nome social, CPF ou telefone para buscar..."
                  className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />

                {selectedPatientLabel.length > 0 && (
                  <p className="mt-1.5 text-xs font-semibold text-[#1E7A84]">
                    Selecionado: {selectedPatientLabel}
                  </p>
                )}

                <div className="mt-2 max-h-36 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70">
                  {isSearchingPatients ? (
                    <p className="px-3 py-2 text-xs text-slate-500">
                      Buscando pacientes...
                    </p>
                  ) : patientResults.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-slate-500">
                      Nenhum paciente encontrado.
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
                              ? "bg-[#E6F6F8] font-semibold text-[#263547]"
                              : "text-slate-700 hover:bg-white"
                          }`}
                        >
                          <span>{label}</span>
                          <span className="tabular-nums text-slate-500">
                            {patient.cpf ?? patient.phone}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="appointment-professional"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Profissional *
                  </label>
                  <select
                    id="appointment-professional"
                    value={formState.professionalId}
                    onChange={(event) => handleProfessionalChange(event.target.value)}
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Especialidade *
                  </label>
                  <select
                    id="appointment-specialty"
                    value={formState.specialtyId}
                    onChange={(event) => handleSpecialtyChange(event.target.value)}
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Consultório / Sala
                  </label>
                  <select
                    id="appointment-room"
                    value={formState.roomId}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, roomId: event.target.value }))
                    }
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-sm font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-sm font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="appointment-start"
                      className="mb-1 block text-sm font-semibold text-slate-800"
                    >
                      Início *
                    </label>
                    <input
                      id="appointment-start"
                      type="time"
                      required
                      value={formState.startTime}
                      onChange={(event) => handleStartTimeChange(event.target.value)}
                      className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="appointment-end"
                      className="mb-1 block text-sm font-semibold text-slate-800"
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
                      className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-sm text-amber-950">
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
                  className="h-4 w-4 rounded border-amber-400 text-[#1E7A84] focus:ring-[#1E7A84]"
                />
                <span>
                  <strong>Encaixe</strong> (permitir sobreposição de horário na agenda)
                </span>
              </label>

              <div>
                <label
                  htmlFor="appointment-notes"
                  className="mb-1 block text-sm font-semibold text-slate-800"
                >
                  Observações administrativas{" "}
                  <span className="font-normal text-slate-500">(opcional)</span>
                </label>
                <textarea
                  id="appointment-notes"
                  rows={2}
                  value={formState.notes}
                  onChange={(event) =>
                    setFormState((prev) => ({ ...prev, notes: event.target.value }))
                  }
                  placeholder="Ex.: Paciente traz exames anteriores de alergologia..."
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#C3E7EC] pt-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSubmitting}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-4 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmitting ? "Agendando..." : "Confirmar Agendamento"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reagendar Agendamento */}
      {rescheduleDraft !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reschedule-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3.5">
              <div>
                <h2
                  id="reschedule-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  Reagendar Atendimento
                </h2>
                <p className="text-xs text-slate-600">
                  {rescheduleDraft.patientDisplayName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRescheduleDraft(null)}
                disabled={isRescheduling}
                aria-label="Fechar modal de reagendamento"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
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
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {rescheduleError}
                </div>
              )}

              <div>
                <label
                  htmlFor="reschedule-date"
                  className="mb-1 block text-xs font-semibold text-slate-700"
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
                  className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="reschedule-start"
                    className="mb-1 block text-xs font-semibold text-slate-700"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reschedule-end"
                    className="mb-1 block text-xs font-semibold text-slate-700"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reschedule-professional"
                  className="mb-1 block text-xs font-semibold text-slate-700"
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
                  className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                  className="mb-1 block text-xs font-semibold text-slate-700"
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
                  className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                >
                  <option value="">Padrão do profissional</option>
                  {catalog.rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.namePt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#C3E7EC] pt-3.5">
                <button
                  type="button"
                  onClick={() => setRescheduleDraft(null)}
                  disabled={isRescheduling}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={isRescheduling}
                  className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] disabled:opacity-60"
                >
                  {isRescheduling ? "Salvando..." : "Salvar Reagendamento"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Cancelar Agendamento */}
      {cancelDraft !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#C3E7EC] bg-red-50/70 px-5 py-3.5">
              <div>
                <h2
                  id="cancel-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  Cancelar Agendamento
                </h2>
                <p className="text-xs text-slate-600">{cancelDraft.patientDisplayName}</p>
              </div>
              <button
                type="button"
                onClick={() => setCancelDraft(null)}
                disabled={isCancelling}
                aria-label="Fechar modal de cancelamento"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-red-100/60 hover:text-[#263547]"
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
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {cancelError}
                </div>
              )}

              <div>
                <label
                  htmlFor="cancel-reason-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Motivo do cancelamento{" "}
                  <span className="font-normal text-slate-500">(opcional)</span>
                </label>
                <textarea
                  id="cancel-reason-input"
                  rows={3}
                  value={cancelDraft.reason}
                  onChange={(event) =>
                    setCancelDraft((prev) =>
                      prev === null ? null : { ...prev, reason: event.target.value },
                    )
                  }
                  placeholder="Ex.: Paciente solicitou remarcação por telefone."
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3.5">
                <button
                  type="button"
                  onClick={() => setCancelDraft(null)}
                  disabled={isCancelling}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={isCancelling}
                  className="inline-flex h-9 items-center rounded-lg bg-red-700 px-4 text-sm font-semibold text-white shadow-xs hover:bg-red-800 disabled:opacity-60"
                >
                  {isCancelling ? "Cancelando..." : "Confirmar Cancelamento"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
