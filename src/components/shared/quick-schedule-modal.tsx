"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent, PointerEvent } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";

const BAHIA_TIMEZONE = "America/Bahia";

const catalogSpecialtySchema = z.object({
  id: z.string(),
  code: z.string(),
  namePt: z.string(),
  defaultDurationMin: z.number(),
});

const catalogProfessionalSchema = z.object({
  id: z.string(),
  userId: z.string(),
  displayName: z.string(),
  councilType: z.string(),
  councilNumber: z.string(),
  councilUf: z.string(),
  defaultRoomId: z.string().nullable(),
  signatureTitlePt: z.string(),
  specialtyIds: z.array(z.string()),
});

const clinicCatalogResponseSchema = z.object({
  data: z.object({
    specialties: z.array(catalogSpecialtySchema),
    professionals: z.array(catalogProfessionalSchema),
  }),
});

const daySlotItemSchema = z.object({
  startIso: z.string(),
  endIso: z.string(),
  startLabel: z.string(),
  endLabel: z.string(),
  roomId: z.string().nullable(),
  status: z.enum(["FREE", "OCCUPIED", "BLOCKED"]),
  blockedReason: z.string().nullable().optional(),
  blockType: z.string().nullable().optional(),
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
  hasConfiguredSchedule: z.boolean(),
  blockedReason: z.string().nullable().optional(),
  blockType: z.string().nullable().optional(),
  slotDurationMinutes: z.number(),
  totalSlots: z.number(),
  bookedSlots: z.number(),
  freeSlots: z.number(),
  slots: z.array(daySlotItemSchema),
});

const daySlotsResponseSchema = z.object({
  data: z.object({
    date: z.string(),
    dayOfWeek: z.number(),
    professionals: z.array(professionalDaySlotGridSchema),
  }),
});

const apiErrorSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
  detail: z.string().optional(),
});

type CatalogSpecialty = z.infer<typeof catalogSpecialtySchema>;
type CatalogProfessional = z.infer<typeof catalogProfessionalSchema>;
type DaySlotItem = z.infer<typeof daySlotItemSchema>;
type ProfessionalDaySlotGrid = z.infer<typeof professionalDaySlotGridSchema>;

export interface QuickScheduleResult {
  readonly date: string;
  readonly startLabel: string;
  readonly professionalName: string;
}

export interface QuickScheduleModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly patientId: string;
  readonly patientName: string;
  readonly defaultDate?: string;
  readonly defaultProfessionalId?: string;
  readonly defaultSpecialtyId?: string;
  readonly referralId?: string;
  readonly title?: string;
  readonly onScheduled: (result: QuickScheduleResult) => void;
}

const WEEKDAY_SHORT_PT: readonly string[] = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const QUICK_JUMP_PRESETS: readonly { readonly label: string; readonly offsetDays: number }[] = [
  { label: "Amanhã", offsetDays: 1 },
  { label: "+15 dias", offsetDays: 15 },
  { label: "+30 dias", offsetDays: 30 },
  { label: "+60 dias", offsetDays: 60 },
];

const MAX_FORWARD_SCAN_DAYS = 14;

export function getTodayBahiaDateString(): string {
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

export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateStr;
  }
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function formatShortDatePtBr(dateStr: string): string {
  const parts = dateStr.split("-");
  const month = parts[1];
  const day = parts[2];
  if (month === undefined || day === undefined) {
    return dateStr;
  }
  return `${day}/${month}`;
}

function formatDateWithWeekdayPtBr(dateStr: string): string {
  const parts = dateStr.split("-");
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (year === undefined || month === undefined || day === undefined) {
    return dateStr;
  }
  const probe = new Date(`${dateStr}T12:00:00-03:00`);
  const weekday = Number.isNaN(probe.getTime()) ? "" : (WEEKDAY_SHORT_PT[probe.getUTCDay()] ?? "");
  return weekday.length > 0 ? `${weekday}, ${day}/${month}/${year}` : `${day}/${month}/${year}`;
}

function extractApiError(rawBody: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fallback;
  }
  if (parsed.data.error?.message !== undefined && parsed.data.error.message.trim().length > 0) {
    return parsed.data.error.message;
  }
  if (parsed.data.detail !== undefined && parsed.data.detail.trim().length > 0) {
    return parsed.data.detail;
  }
  return fallback;
}

function isBackdropPointerEvent(
  event: PointerEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>,
  dialog: HTMLDialogElement,
): boolean {
  if (event.target !== dialog) {
    return false;
  }
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

export function QuickScheduleModal({
  open,
  onClose,
  patientId,
  patientName,
  defaultDate,
  defaultProfessionalId,
  defaultSpecialtyId,
  referralId,
  title,
  onScheduled,
}: QuickScheduleModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOnBackdropRef = useRef(false);
  const [catalogSpecialties, setCatalogSpecialties] = useState<readonly CatalogSpecialty[]>([]);
  const [catalogProfessionals, setCatalogProfessionals] = useState<readonly CatalogProfessional[]>(
    [],
  );
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState<string>(
    () => defaultDate ?? getTodayBahiaDateString(),
  );
  const [selectedProfessionalId, setSelectedProfessionalId] = useState<string>(
    () => defaultProfessionalId ?? "",
  );
  const [selectedSpecialtyId, setSelectedSpecialtyId] = useState<string>(
    () => defaultSpecialtyId ?? "",
  );

  const [dayGrid, setDayGrid] = useState<ProfessionalDaySlotGrid | null>(null);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [selectedSlotStartIso, setSelectedSlotStartIso] = useState<string | null>(null);
  const [isEncaixe, setIsEncaixe] = useState(false);

  const [isScanningNextDay, setIsScanningNextDay] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const todayStr = useMemo(() => getTodayBahiaDateString(), []);
  const catalogLoadedRef = useRef(false);

  // Reset modal state whenever opened or target defaults change
  useEffect(() => {
    if (!open) {
      return;
    }
    setSelectedDate(defaultDate ?? getTodayBahiaDateString());
    setSelectedSlotStartIso(null);
    setIsEncaixe(false);
    setSubmitError(null);
    setSlotsError(null);
    setScanMessage(null);
    if (defaultProfessionalId !== undefined && defaultProfessionalId.length > 0) {
      setSelectedProfessionalId(defaultProfessionalId);
    }
    if (defaultSpecialtyId !== undefined && defaultSpecialtyId.length > 0) {
      setSelectedSpecialtyId(defaultSpecialtyId);
    }
  }, [open, defaultDate, defaultProfessionalId, defaultSpecialtyId]);

  // Sync native <dialog> modal state with `open` prop
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Load clinic catalog on first open
  useEffect(() => {
    if (!open) {
      return;
    }

    if (catalogLoadedRef.current && catalogProfessionals.length > 0) {
      // Ensure valid default selection against cached catalog
      setSelectedProfessionalId((prev) => {
        if (
          defaultProfessionalId !== undefined &&
          catalogProfessionals.some((p) => p.id === defaultProfessionalId)
        ) {
          return defaultProfessionalId;
        }
        if (prev.length > 0 && catalogProfessionals.some((p) => p.id === prev)) {
          return prev;
        }
        if (defaultSpecialtyId !== undefined) {
          const bySpec = catalogProfessionals.find((p) =>
            p.specialtyIds.includes(defaultSpecialtyId),
          );
          if (bySpec !== undefined) {
            return bySpec.id;
          }
        }
        return catalogProfessionals[0]?.id ?? "";
      });
      return;
    }

    let cancelled = false;
    async function loadCatalog(): Promise<void> {
      setIsLoadingCatalog(true);
      setCatalogError(null);
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        const rawBody: unknown = await response.json().catch(() => null);
        if (cancelled) {
          return;
        }
        if (!response.ok) {
          setCatalogError(
            extractApiError(rawBody, "Não foi possível carregar os profissionais da clínica."),
          );
          return;
        }
        const parsed = clinicCatalogResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setCatalogError("Formato inesperado ao carregar o catálogo da clínica.");
          return;
        }

        const profs = parsed.data.data.professionals;
        const specs = parsed.data.data.specialties;
        catalogLoadedRef.current = true;
        setCatalogProfessionals(profs);
        setCatalogSpecialties(specs);

        const resolvedProf =
          (defaultProfessionalId !== undefined
            ? profs.find((p) => p.id === defaultProfessionalId)
            : undefined) ??
          (defaultSpecialtyId !== undefined
            ? profs.find((p) => p.specialtyIds.includes(defaultSpecialtyId))
            : undefined) ??
          profs[0];

        const resolvedProfId = resolvedProf?.id ?? "";
        setSelectedProfessionalId(resolvedProfId);

        const resolvedSpecId =
          (defaultSpecialtyId !== undefined && specs.some((s) => s.id === defaultSpecialtyId)
            ? defaultSpecialtyId
            : undefined) ??
          resolvedProf?.specialtyIds[0] ??
          specs[0]?.id ??
          "";
        setSelectedSpecialtyId(resolvedSpecId);
      } catch {
        if (!cancelled) {
          setCatalogError("Erro de conexão ao carregar catálogo de agendamentos.");
        }
      } finally {
        if (!cancelled) {
          setIsLoadingCatalog(false);
        }
      }
    }

    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [open, defaultProfessionalId, defaultSpecialtyId, catalogProfessionals]);

  // Keep specialty synchronized with selected professional when catalog is ready
  const selectedProfessional = useMemo(
    () => catalogProfessionals.find((p) => p.id === selectedProfessionalId) ?? null,
    [catalogProfessionals, selectedProfessionalId],
  );

  const availableSpecialties = useMemo(() => {
    if (selectedProfessional !== null && selectedProfessional.specialtyIds.length > 0) {
      const filtered = catalogSpecialties.filter((spec) =>
        selectedProfessional.specialtyIds.includes(spec.id),
      );
      if (filtered.length > 0) {
        return filtered;
      }
    }
    return catalogSpecialties;
  }, [catalogSpecialties, selectedProfessional]);

  useEffect(() => {
    if (availableSpecialties.length === 0) {
      return;
    }
    if (!availableSpecialties.some((spec) => spec.id === selectedSpecialtyId)) {
      setSelectedSpecialtyId(availableSpecialties[0]?.id ?? "");
    }
  }, [availableSpecialties, selectedSpecialtyId]);

  // Fetch day slots whenever date or professional changes
  const fetchDaySlots = useCallback(
    async (dateStr: string, professionalId: string): Promise<ProfessionalDaySlotGrid | null> => {
      const params = new URLSearchParams({
        date: dateStr,
        professionalId,
        mode: "day",
      });
      const response = await apiFetch(`/api/v1/appointments/slots?${params.toString()}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 403) {
          throw new Error(
            "Sem permissão para visualizar a agenda deste profissional. Utilize a opção de notificar a recepção para encaminhar a outro profissional.",
          );
        }
        throw new Error(
          extractApiError(rawBody, "Não foi possível consultar os horários disponíveis."),
        );
      }
      const parsed = daySlotsResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new Error("Formato inesperado ao carregar disponibilidade.");
      }
      return parsed.data.data.professionals[0] ?? null;
    },
    [],
  );

  useEffect(() => {
    if (!open || selectedProfessionalId.length === 0 || selectedDate.length === 0) {
      return;
    }

    let cancelled = false;
    async function loadSlots(): Promise<void> {
      setIsLoadingSlots(true);
      setSlotsError(null);
      setSelectedSlotStartIso(null);
      setIsEncaixe(false);
      setScanMessage(null);
      try {
        const grid = await fetchDaySlots(selectedDate, selectedProfessionalId);
        if (!cancelled) {
          setDayGrid(grid);
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setDayGrid(null);
          setSlotsError(
            error instanceof Error
              ? error.message
              : "Erro de conexão ao consultar horários disponíveis.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSlots(false);
        }
      }
    }

    void loadSlots();
    return () => {
      cancelled = true;
    };
  }, [open, selectedDate, selectedProfessionalId, fetchDaySlots]);

  async function handleFindNextAvailableDay(): Promise<void> {
    if (selectedProfessionalId.length === 0 || isScanningNextDay) {
      return;
    }
    setIsScanningNextDay(true);
    setScanMessage(null);
    setSlotsError(null);

    try {
      for (let offset = 1; offset <= MAX_FORWARD_SCAN_DAYS; offset += 1) {
        const candidateDate = addDaysToIsoDate(selectedDate, offset);
        const grid = await fetchDaySlots(candidateDate, selectedProfessionalId);
        if (grid !== null && grid.worksToday && grid.freeSlots > 0) {
          setSelectedDate(candidateDate);
          setDayGrid(grid);
          setSelectedSlotStartIso(null);
          setIsEncaixe(false);
          return;
        }
      }
      setScanMessage(
        `Nenhum horário livre encontrado nos próximos ${MAX_FORWARD_SCAN_DAYS} dias para este profissional.`,
      );
    } catch (error: unknown) {
      setSlotsError(
        error instanceof Error ? error.message : "Erro ao buscar o próximo dia disponível.",
      );
    } finally {
      setIsScanningNextDay(false);
    }
  }

  const visibleSlots: readonly DaySlotItem[] = useMemo(() => {
    if (dayGrid === null) {
      return [];
    }
    if (isEncaixe) {
      return dayGrid.slots.filter((slot) => slot.status !== "BLOCKED");
    }
    return dayGrid.slots.filter((slot) => slot.status === "FREE");
  }, [dayGrid, isEncaixe]);

  const selectedSlot: DaySlotItem | null = useMemo(() => {
    if (selectedSlotStartIso === null || dayGrid === null) {
      return null;
    }
    const matched = dayGrid.slots.find((slot) => slot.startIso === selectedSlotStartIso) ?? null;
    if (matched === null || matched.status === "BLOCKED") {
      return null;
    }
    return matched;
  }, [dayGrid, selectedSlotStartIso]);

  async function handleConfirmBooking(): Promise<void> {
    if (
      selectedSlot === null ||
      selectedProfessionalId.length === 0 ||
      selectedSpecialtyId.length === 0 ||
      isSubmitting
    ) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const roomId =
        selectedSlot.roomId ??
        dayGrid?.defaultRoomId ??
        selectedProfessional?.defaultRoomId ??
        null;

      const payload: {
        patientId: string;
        professionalId: string;
        specialtyId: string;
        roomId?: string | null;
        scheduledStart: string;
        scheduledEnd: string;
        appointmentType: "FOLLOW_UP" | "WALK_IN";
        isWalkIn?: boolean;
        allowOverlap?: boolean;
        referralId?: string;
      } = {
        patientId,
        professionalId: selectedProfessionalId,
        specialtyId: selectedSpecialtyId,
        roomId,
        scheduledStart: selectedSlot.startIso,
        scheduledEnd: selectedSlot.endIso,
        appointmentType: isEncaixe ? "WALK_IN" : "FOLLOW_UP",
      };

      if (isEncaixe) {
        payload.isWalkIn = true;
        payload.allowOverlap = true;
      }
      if (referralId !== undefined && referralId.length > 0) {
        payload.referralId = referralId;
      }

      const response = await apiFetch("/api/v1/appointments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setSubmitError(extractApiError(rawBody, "Não foi possível confirmar o agendamento."));
        return;
      }

      const profName =
        dayGrid?.professionalName ?? selectedProfessional?.displayName ?? "Profissional";

      onScheduled({
        date: selectedDate,
        startLabel: selectedSlot.startLabel,
        professionalName: profName,
      });
      onClose();
    } catch {
      setSubmitError("Erro de conexão ao confirmar o agendamento.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const modalTitle = title ?? "Agendar Retorno / Horário";
  const dayBlockedReason =
    dayGrid?.blockedReason !== undefined &&
    dayGrid.blockedReason !== null &&
    dayGrid.blockedReason.length > 0
      ? dayGrid.blockedReason
      : null;
  const hasOccupiedSlots =
    dayGrid !== null && dayGrid.slots.some((slot) => slot.status === "OCCUPIED");
  const isAllSlotsBlocked =
    dayGrid !== null &&
    dayGrid.worksToday &&
    dayGrid.freeSlots === 0 &&
    !hasOccupiedSlots &&
    dayGrid.slots.some((slot) => slot.status === "BLOCKED");
  const isDayFull =
    dayGrid !== null && dayGrid.worksToday && dayGrid.freeSlots === 0 && hasOccupiedSlots;
  const isDayOff = dayGrid !== null && !dayGrid.worksToday;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting) {
          onClose();
        }
      }}
      onPointerDown={(event) => {
        const dialog = dialogRef.current;
        pointerDownOnBackdropRef.current =
          !isSubmitting && dialog !== null && isBackdropPointerEvent(event, dialog);
      }}
      onClick={(event) => {
        const dialog = dialogRef.current;
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (
          startedOnBackdrop &&
          !isSubmitting &&
          dialog !== null &&
          isBackdropPointerEvent(event, dialog)
        ) {
          onClose();
        }
      }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl flex-col overflow-hidden overscroll-contain rounded-2xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl open:flex backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-neutral-900/50 backdrop:backdrop-blur-[1px]"
    >
      {open ? (
        <>
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-neutral-200 bg-primary-50/70 px-5 py-3.5">
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-base font-bold text-neutral-900">
                {modalTitle}
              </h2>
              <p className="mt-0.5 truncate text-xs text-neutral-900/80">
                Paciente: <strong className="font-semibold text-neutral-900">{patientName}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label="Fechar modal de agendamento"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-900/70 transition-colors hover:bg-primary-50 hover:text-neutral-900 disabled:opacity-50"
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

          {/* Body */}
          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            {/* Top Controls: Quick Jump + Date Picker */}
            <div className="space-y-3 rounded-xl border border-neutral-200/80 bg-neutral-50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_JUMP_PRESETS.map((preset) => {
                    const targetDate = addDaysToIsoDate(todayStr, preset.offsetDays);
                    const isActive = selectedDate === targetDate;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setSelectedDate(targetDate)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                          isActive
                            ? "border-primary-600 bg-primary-600 text-white"
                            : "border-neutral-200 bg-white text-neutral-900 hover:bg-primary-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Dia anterior"
                    onClick={() => setSelectedDate((prev) => addDaysToIsoDate(prev, -1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-xs font-bold text-neutral-900 transition-colors hover:bg-primary-50"
                  >
                    ◀
                  </button>
                  <input
                    type="date"
                    aria-label="Data do agendamento"
                    value={selectedDate}
                    onChange={(event) => {
                      if (event.target.value.length === 10) {
                        setSelectedDate(event.target.value);
                      }
                    }}
                    className="h-8 rounded-lg border border-neutral-200 bg-white px-2 text-xs font-semibold tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                  <button
                    type="button"
                    aria-label="Próximo dia"
                    onClick={() => setSelectedDate((prev) => addDaysToIsoDate(prev, 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-xs font-bold text-neutral-900 transition-colors hover:bg-primary-50"
                  >
                    ▶
                  </button>
                </div>
              </div>

              {/* Professional & Specialty Selectors */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="quick-schedule-professional"
                    className="mb-1 block text-[11px] font-semibold text-neutral-900"
                  >
                    Profissional
                  </label>
                  <select
                    id="quick-schedule-professional"
                    disabled={isLoadingCatalog || catalogProfessionals.length === 0}
                    value={selectedProfessionalId}
                    onChange={(event) => setSelectedProfessionalId(event.target.value)}
                    className="block h-9 w-full rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-60"
                  >
                    {catalogProfessionals.length === 0 ? (
                      <option value="">
                        {isLoadingCatalog ? "Carregando..." : "Nenhum profissional"}
                      </option>
                    ) : (
                      catalogProfessionals.map((prof) => (
                        <option key={prof.id} value={prof.id}>
                          {prof.displayName} ({prof.councilType}-{prof.councilUf})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="quick-schedule-specialty"
                    className="mb-1 block text-[11px] font-semibold text-neutral-900"
                  >
                    Especialidade
                  </label>
                  <select
                    id="quick-schedule-specialty"
                    disabled={isLoadingCatalog || availableSpecialties.length === 0}
                    value={selectedSpecialtyId}
                    onChange={(event) => setSelectedSpecialtyId(event.target.value)}
                    className="block h-9 w-full rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-60"
                  >
                    {availableSpecialties.length === 0 ? (
                      <option value="">
                        {isLoadingCatalog ? "Carregando..." : "Nenhuma especialidade"}
                      </option>
                    ) : (
                      availableSpecialties.map((spec) => (
                        <option key={spec.id} value={spec.id}>
                          {spec.namePt}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </div>

            {/* Error Alerts */}
            {(catalogError !== null || slotsError !== null || submitError !== null) && (
              <div
                role="alert"
                className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-xs font-medium text-danger-800"
              >
                {submitError ?? slotsError ?? catalogError}
              </div>
            )}

            {/* Availability Header & Slot Grid */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-bold text-neutral-900 tabular-nums">
                    Horários em {formatDateWithWeekdayPtBr(selectedDate)}
                  </h3>
                  {dayGrid !== null && dayGrid.worksToday && (
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        dayGrid.freeSlots > 0
                          ? "border-primary-300 bg-primary-50 text-primary-700"
                          : "border-warning-200 bg-warning-50 text-warning-900"
                      }`}
                    >
                      {dayGrid.freeSlots} {dayGrid.freeSlots === 1 ? "livre" : "livres"} de{" "}
                      {dayGrid.totalSlots}
                    </span>
                  )}
                  {dayGrid !== null && !dayGrid.worksToday && dayBlockedReason !== null && (
                    <span className="inline-flex items-center rounded-full border border-warning-300 bg-warning-100/80 px-2 py-0.5 text-[11px] font-semibold text-warning-950">
                      Bloqueado
                    </span>
                  )}
                </div>

                {isDayFull && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-warning-200 bg-warning-50 px-2.5 py-1 text-xs font-semibold text-warning-900">
                    <input
                      type="checkbox"
                      checked={isEncaixe}
                      onChange={(event) => {
                        setIsEncaixe(event.target.checked);
                        setSelectedSlotStartIso(null);
                      }}
                      className="h-3.5 w-3.5 rounded border-warning-400 text-primary-700 focus:ring-primary-600"
                    />
                    <span>Liberar Encaixe</span>
                  </label>
                )}
              </div>

              {isLoadingSlots ? (
                <div
                  aria-busy="true"
                  className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6"
                >
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-10 animate-pulse rounded-lg border border-neutral-200/60 bg-neutral-50"
                    />
                  ))}
                </div>
              ) : isDayOff || isAllSlotsBlocked ? (
                <div
                  className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center ${
                    dayBlockedReason !== null || isAllSlotsBlocked
                      ? "border-warning-300 bg-warning-50/60"
                      : "border-neutral-200 bg-neutral-50/70"
                  }`}
                >
                  {dayBlockedReason !== null || isAllSlotsBlocked ? (
                    <>
                      <span className="inline-flex items-center rounded-full border border-warning-300 bg-warning-100/80 px-2.5 py-0.5 text-xs font-semibold text-warning-950">
                        Bloqueado •{" "}
                        {dayBlockedReason ??
                          dayGrid.slots.find((slot) => slot.status === "BLOCKED")?.blockedReason ??
                          "Horários bloqueados"}
                      </span>
                      <p className="text-xs text-warning-950/80">
                        {dayGrid.professionalName} possui bloqueio de agenda em{" "}
                        <span className="font-semibold tabular-nums">
                          {formatDateWithWeekdayPtBr(selectedDate)}
                        </span>
                        .
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-neutral-900">
                        {dayGrid.hasConfiguredSchedule
                          ? "Não atende neste dia"
                          : "Agenda não configurada"}
                      </p>
                      <p className="text-xs text-neutral-900/70">
                        {dayGrid.professionalName} não possui grade configurada para{" "}
                        <span className="tabular-nums">
                          {formatDateWithWeekdayPtBr(selectedDate)}
                        </span>
                        .
                      </p>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={isScanningNextDay}
                    onClick={() => {
                      void handleFindNextAvailableDay();
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-60"
                  >
                    {isScanningNextDay ? "Buscando próximo dia..." : "Próximo dia disponível →"}
                  </button>
                  {scanMessage !== null && (
                    <p className="text-xs font-medium text-warning-800">{scanMessage}</p>
                  )}
                </div>
              ) : isDayFull && !isEncaixe ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-warning-300 bg-warning-50/50 px-4 py-7 text-center">
                  <p className="text-sm font-semibold text-neutral-900">Agenda lotada neste dia</p>
                  <p className="text-xs text-neutral-900/75">
                    Todos os {dayGrid.totalSlots} horários de {dayGrid.professionalName} já estão
                    ocupados. Avance para o próximo dia livre ou ative{" "}
                    <strong>Liberar Encaixe</strong>.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={isScanningNextDay}
                      onClick={() => {
                        void handleFindNextAvailableDay();
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-60"
                    >
                      {isScanningNextDay ? "Buscando próximo dia..." : "Próximo dia disponível →"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEncaixe(true)}
                      className="inline-flex h-9 items-center rounded-lg border border-warning-300 bg-white px-3.5 text-xs font-semibold text-warning-900 transition-colors hover:bg-warning-50"
                    >
                      Agendar como Encaixe
                    </button>
                  </div>
                  {scanMessage !== null && (
                    <p className="text-xs font-medium text-warning-800">{scanMessage}</p>
                  )}
                </div>
              ) : visibleSlots.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
                  {visibleSlots.map((slot) => {
                    const isSelected = selectedSlotStartIso === slot.startIso;
                    const isOccupiedSlot = slot.status === "OCCUPIED";
                    return (
                      <button
                        key={slot.startIso}
                        type="button"
                        onClick={() => setSelectedSlotStartIso(slot.startIso)}
                        className={`flex flex-col items-center justify-center rounded-lg border px-2 py-2 text-xs font-semibold tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 ${
                          isSelected
                            ? "border-primary-600 bg-primary-600 text-white shadow-xs"
                            : isOccupiedSlot
                              ? "border-warning-300 bg-warning-50/70 text-warning-900 hover:bg-warning-100"
                              : "border-primary-300 bg-primary-50/60 text-neutral-900 hover:border-primary-600 hover:bg-primary-50"
                        }`}
                      >
                        <span>{slot.startLabel}</span>
                        {isOccupiedSlot && (
                          <span
                            className={`mt-0.5 text-[10px] font-medium ${
                              isSelected ? "text-primary-50" : "text-warning-700"
                            }`}
                          >
                            Encaixe
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                slotsError === null && (
                  <p className="rounded-xl border border-dashed border-neutral-200 bg-neutral-50/60 px-4 py-6 text-center text-xs text-neutral-900/70">
                    Selecione um profissional e uma data para visualizar os horários disponíveis.
                  </p>
                )
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 bg-neutral-50 px-5 py-3">
            <div className="min-w-0 text-xs text-neutral-900/80">
              {selectedSlot !== null ? (
                <span className="font-medium tabular-nums">
                  Horário selecionado:{" "}
                  <strong className="font-bold text-neutral-900">
                    {formatShortDatePtBr(selectedDate)} às {selectedSlot.startLabel}
                  </strong>
                  {isEncaixe ? " (Encaixe)" : ""}
                </span>
              ) : (
                <span>Clique em um horário livre para habilitar a confirmação.</span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="inline-flex h-9 items-center rounded-lg border border-neutral-200 bg-white px-3.5 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  selectedSlot === null ||
                  selectedProfessionalId.length === 0 ||
                  selectedSpecialtyId.length === 0 ||
                  isSubmitting
                }
                onClick={() => {
                  void handleConfirmBooking();
                }}
                className="inline-flex h-9 items-center rounded-lg bg-primary-600 px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting
                  ? "Agendando..."
                  : selectedSlot !== null
                    ? `Confirmar ${isEncaixe ? "Encaixe" : "Agendamento"} (${formatShortDatePtBr(selectedDate)} às ${selectedSlot.startLabel})`
                    : "Confirmar Agendamento"}
              </button>
            </div>
          </div>
        </>
      ) : null}
    </dialog>
  );
}
