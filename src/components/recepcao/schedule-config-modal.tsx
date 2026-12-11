"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, MouseEvent, PointerEvent } from "react";
import { z } from "zod";
import { SCHEDULE_BLOCK_TYPES } from "@/db/schema/enums";
import type { ScheduleBlockType } from "@/db/schema/enums";
import { formatIsoDateToBr, getTodayBahiaIso, parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";
import { apiFetch } from "@/lib/client/api-fetch";

export interface ScheduleConfigModalProps {
  readonly isOpen: boolean;
  readonly catalog: ClinicCatalogDto;
  readonly initialProfessionalId?: string | undefined;
  readonly onClose: () => void;
  readonly onSaved: (professionalName: string, customMessage?: string) => void;
}

type ScheduleConfigTab = "weekly" | "blocks";

const SCHEDULE_BLOCK_TYPE_LABELS: Readonly<Record<ScheduleBlockType, string>> = {
  HOLIDAY: "Feriado",
  VACATION: "Férias",
  UNAVAILABLE: "Indisponível",
  MAINTENANCE: "Manutenção",
};

const SCHEDULE_BLOCK_TYPE_STYLES: Readonly<Record<ScheduleBlockType, string>> = {
  HOLIDAY: "border-amber-200 bg-amber-50 text-amber-900",
  VACATION: "border-sky-200 bg-sky-50 text-sky-900",
  UNAVAILABLE: "border-slate-200 bg-slate-100 text-slate-700",
  MAINTENANCE: "border-orange-200 bg-orange-50 text-orange-900",
};

const calendarBlockItemSchema = z.object({
  id: z.string(),
  professionalId: z.string().nullable(),
  professionalName: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES),
  reason: z.string(),
  createdByUserId: z.string(),
  createdAt: z.string(),
});

type CalendarBlockItemDto = z.infer<typeof calendarBlockItemSchema>;

const listCalendarBlocksResponseSchema = z.object({
  data: z.array(calendarBlockItemSchema),
});

const SLOT_DURATION_OPTIONS = [15, 20, 30, 45, 60] as const;

const WEEKDAYS_ORDERED: readonly {
  readonly dayOfWeek: number;
  readonly label: string;
  readonly shortLabel: string;
  readonly isWeekend?: boolean;
}[] = [
  { dayOfWeek: 1, label: "Segunda-feira", shortLabel: "Seg" },
  { dayOfWeek: 2, label: "Terça-feira", shortLabel: "Ter" },
  { dayOfWeek: 3, label: "Quarta-feira", shortLabel: "Qua" },
  { dayOfWeek: 4, label: "Quinta-feira", shortLabel: "Qui" },
  { dayOfWeek: 5, label: "Sexta-feira", shortLabel: "Sex" },
  { dayOfWeek: 6, label: "Sábado", shortLabel: "Sáb", isWeekend: true },
  { dayOfWeek: 0, label: "Domingo", shortLabel: "Dom", isWeekend: true },
];

const scheduleBlockResponseSchema = z.object({
  id: z.string(),
  professionalId: z.string(),
  dayOfWeek: z.number(),
  startTime: z.string(),
  endTime: z.string(),
  slotDurationMinutes: z.number(),
  roomId: z.string().nullable(),
  roomName: z.string().nullable(),
  specialtyId: z.string().nullable(),
  specialtyName: z.string().nullable(),
  isActive: z.boolean(),
});

const listSchedulesResponseSchema = z.object({
  data: z.array(scheduleBlockResponseSchema),
});

interface DayScheduleDraft {
  readonly dayOfWeek: number;
  enabled: boolean;
  morningStart: string;
  morningEnd: string;
  hasAfternoon: boolean;
  afternoonStart: string;
  afternoonEnd: string;
}

function createEmptyWeekDraft(): DayScheduleDraft[] {
  return WEEKDAYS_ORDERED.map((day) => ({
    dayOfWeek: day.dayOfWeek,
    enabled: false,
    morningStart: "08:00",
    morningEnd: "12:00",
    hasAfternoon: false,
    afternoonStart: "14:00",
    afternoonEnd: "18:00",
  }));
}

function toMinutes(hhMm: string): number {
  const parts = hhMm.split(":");
  const hours = Number(parts[0] ?? "0");
  const minutes = Number(parts[1] ?? "0");
  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return -1;
  }
  return hours * 60 + minutes;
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

function ClockIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 text-[#1E7A84]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function CalendarOffIcon() {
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
      <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
      <line x1="16" x2="16" y1="2" y2="6" />
      <line x1="8" x2="8" y1="2" y2="6" />
      <line x1="3" x2="21" y1="10" y2="10" />
      <path d="m10 14 4 4" />
      <path d="m14 14-4 4" />
    </svg>
  );
}

function formatBlockDateRange(startDate: string, endDate: string): string {
  if (startDate === endDate) {
    return formatIsoDateToBr(startDate);
  }
  return `${formatIsoDateToBr(startDate)} a ${formatIsoDateToBr(endDate)}`;
}

function formatBlockTimeWindow(startTime: string | null, endTime: string | null): string {
  if (startTime === null || endTime === null) {
    return "Dia inteiro";
  }
  return `${startTime.slice(0, 5)}–${endTime.slice(0, 5)}`;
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

export function ScheduleConfigModal({
  isOpen,
  catalog,
  initialProfessionalId,
  onClose,
  onSaved,
}: ScheduleConfigModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOnBackdropRef = useRef(false);
  const [activeTab, setActiveTab] = useState<ScheduleConfigTab>("weekly");

  const [selectedProfessionalId, setSelectedProfessionalId] = useState<string>(() => {
    if (
      initialProfessionalId !== undefined &&
      initialProfessionalId.length > 0 &&
      catalog.professionals.some((p) => p.id === initialProfessionalId)
    ) {
      return initialProfessionalId;
    }
    return catalog.professionals[0]?.id ?? "";
  });

  const [slotDurationMinutes, setSlotDurationMinutes] = useState<number>(30);
  const [roomId, setRoomId] = useState<string>("");
  const [days, setDays] = useState<DayScheduleDraft[]>(() => createEmptyWeekDraft());
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hasConfiguredBlocks, setHasConfiguredBlocks] = useState(false);

  // Calendar blocks / holidays tab state
  const [calendarBlocks, setCalendarBlocks] = useState<readonly CalendarBlockItemDto[]>([]);
  const [isLoadingBlocks, setIsLoadingBlocks] = useState(false);
  const [blocksError, setBlocksError] = useState<string | null>(null);
  const [blocksSuccess, setBlocksSuccess] = useState<string | null>(null);
  const [blockScopeProfessionalId, setBlockScopeProfessionalId] = useState<string>("");
  const [blockType, setBlockType] = useState<ScheduleBlockType>("HOLIDAY");
  const [blockStartDate, setBlockStartDate] = useState<string>(() => getTodayBahiaIso());
  const [blockEndDate, setBlockEndDate] = useState<string>(() => getTodayBahiaIso());
  const [blockAllDay, setBlockAllDay] = useState<boolean>(true);
  const [blockStartTime, setBlockStartTime] = useState<string>("08:00");
  const [blockEndTime, setBlockEndTime] = useState<string>("12:00");
  const [blockReason, setBlockReason] = useState<string>("");
  const [isCreatingBlock, setIsCreatingBlock] = useState(false);
  const [deletingBlockId, setDeletingBlockId] = useState<string | null>(null);

  const isBusy = isSaving || isCreatingBlock || deletingBlockId !== null;

  // Sync professional when modal opens with a specific doctor pre-selected
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setBlocksError(null);
    setBlocksSuccess(null);
    if (
      initialProfessionalId !== undefined &&
      initialProfessionalId.length > 0 &&
      catalog.professionals.some((p) => p.id === initialProfessionalId)
    ) {
      setSelectedProfessionalId(initialProfessionalId);
    } else if (selectedProfessionalId.length === 0 && catalog.professionals[0] !== undefined) {
      setSelectedProfessionalId(catalog.professionals[0].id);
    }
  }, [isOpen, initialProfessionalId, catalog.professionals, selectedProfessionalId]);

  // Sync native <dialog> modal state with `isOpen` prop
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  const loadCalendarBlocks = useCallback(async () => {
    setIsLoadingBlocks(true);
    setBlocksError(null);
    try {
      const todayIso = getTodayBahiaIso();
      const params = new URLSearchParams({ fromDate: todayIso });
      const response = await apiFetch(`/api/v1/schedule-blocks?${params.toString()}`, {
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
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível carregar os bloqueios e feriados.",
        );
        setBlocksError(parsedErr.message);
        return;
      }

      const parsed = listCalendarBlocksResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setBlocksError("Formato inesperado ao carregar bloqueios de agenda.");
        return;
      }

      setCalendarBlocks(parsed.data.data);
    } catch {
      setBlocksError("Erro de conexão ao carregar bloqueios e feriados.");
    } finally {
      setIsLoadingBlocks(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || activeTab !== "blocks") {
      return;
    }
    void loadCalendarBlocks();
  }, [isOpen, activeTab, loadCalendarBlocks]);

  const loadProfessionalSchedule = useCallback(
    async (profId: string) => {
      if (profId.length === 0) {
        return;
      }
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const params = new URLSearchParams({ professionalId: profId });
        const response = await apiFetch(`/api/v1/schedules?${params.toString()}`, {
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
          const parsedErr = parseApiError(
            rawBody,
            "Não foi possível carregar os horários deste profissional.",
          );
          setErrorMessage(parsedErr.message);
          return;
        }

        const parsed = listSchedulesResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setErrorMessage("Formato inesperado ao carregar horários.");
          return;
        }

        const blocks = parsed.data.data;
        const prof = catalog.professionals.find((item) => item.id === profId);

        if (blocks.length === 0) {
          setHasConfiguredBlocks(false);
          setDays(createEmptyWeekDraft());
          setSlotDurationMinutes(30);
          setRoomId(prof?.defaultRoomId ?? "");
          return;
        }

        setHasConfiguredBlocks(true);
        const firstBlock = blocks[0];
        setSlotDurationMinutes(firstBlock?.slotDurationMinutes ?? 30);
        setRoomId(firstBlock?.roomId ?? prof?.defaultRoomId ?? "");

        const blocksByDay = new Map<number, typeof blocks>();
        for (const block of blocks) {
          const list = blocksByDay.get(block.dayOfWeek) ?? [];
          list.push(block);
          blocksByDay.set(block.dayOfWeek, list);
        }

        const nextDraft = WEEKDAYS_ORDERED.map((weekday) => {
          const dayBlocks = (blocksByDay.get(weekday.dayOfWeek) ?? []).sort(
            (a, b) => toMinutes(a.startTime) - toMinutes(b.startTime),
          );
          if (dayBlocks.length === 0) {
            return {
              dayOfWeek: weekday.dayOfWeek,
              enabled: false,
              morningStart: "08:00",
              morningEnd: "12:00",
              hasAfternoon: false,
              afternoonStart: "14:00",
              afternoonEnd: "18:00",
            };
          }
          const first = dayBlocks[0];
          const second = dayBlocks[1];
          return {
            dayOfWeek: weekday.dayOfWeek,
            enabled: true,
            morningStart: first?.startTime ?? "08:00",
            morningEnd: first?.endTime ?? "12:00",
            hasAfternoon: second !== undefined,
            afternoonStart: second?.startTime ?? "14:00",
            afternoonEnd: second?.endTime ?? "18:00",
          };
        });

        setDays(nextDraft);
      } catch {
        setErrorMessage("Erro de conexão ao carregar horários do profissional.");
      } finally {
        setIsLoading(false);
      }
    },
    [catalog.professionals],
  );

  useEffect(() => {
    if (!isOpen || selectedProfessionalId.length === 0) {
      return;
    }
    void loadProfessionalSchedule(selectedProfessionalId);
  }, [isOpen, selectedProfessionalId, loadProfessionalSchedule]);

  function applyPreset(preset: "full_weekdays" | "morning_weekdays" | "clear"): void {
    setErrorMessage(null);
    setDays(
      WEEKDAYS_ORDERED.map((day) => {
        const isMonToFri = day.dayOfWeek >= 1 && day.dayOfWeek <= 5;
        if (preset === "clear") {
          return {
            dayOfWeek: day.dayOfWeek,
            enabled: false,
            morningStart: "08:00",
            morningEnd: "12:00",
            hasAfternoon: false,
            afternoonStart: "14:00",
            afternoonEnd: "18:00",
          };
        }
        if (preset === "full_weekdays") {
          return {
            dayOfWeek: day.dayOfWeek,
            enabled: isMonToFri,
            morningStart: "08:00",
            morningEnd: "12:00",
            hasAfternoon: isMonToFri,
            afternoonStart: "14:00",
            afternoonEnd: "18:00",
          };
        }
        return {
          dayOfWeek: day.dayOfWeek,
          enabled: isMonToFri,
          morningStart: "08:00",
          morningEnd: "12:00",
          hasAfternoon: false,
          afternoonStart: "14:00",
          afternoonEnd: "18:00",
        };
      }),
    );
  }

  function updateDay(
    dayOfWeek: number,
    updater: (current: DayScheduleDraft) => DayScheduleDraft,
  ): void {
    setDays((prev) => prev.map((row) => (row.dayOfWeek === dayOfWeek ? updater(row) : row)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSaving || selectedProfessionalId.length === 0) {
      return;
    }
    setErrorMessage(null);

    const prof = catalog.professionals.find((item) => item.id === selectedProfessionalId);
    const defaultSpecId = prof?.specialtyIds[0] ?? null;

    const blocks: Array<{
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      slotDurationMinutes: number;
      roomId: string | null;
      specialtyId: string | null;
    }> = [];

    for (const day of days) {
      if (!day.enabled) {
        continue;
      }

      const dayLabel = WEEKDAYS_ORDERED.find((w) => w.dayOfWeek === day.dayOfWeek)?.label ?? "Dia";
      const mStart = toMinutes(day.morningStart);
      const mEnd = toMinutes(day.morningEnd);

      if (mStart < 0 || mEnd < 0 || mEnd <= mStart) {
        setErrorMessage(`${dayLabel}: o horário de término da manhã deve ser posterior ao início.`);
        return;
      }

      blocks.push({
        dayOfWeek: day.dayOfWeek,
        startTime: day.morningStart,
        endTime: day.morningEnd,
        slotDurationMinutes,
        roomId: roomId.length > 0 ? roomId : null,
        specialtyId: defaultSpecId,
      });

      if (day.hasAfternoon) {
        const aStart = toMinutes(day.afternoonStart);
        const aEnd = toMinutes(day.afternoonEnd);
        if (aStart < 0 || aEnd < 0 || aEnd <= aStart) {
          setErrorMessage(
            `${dayLabel}: o horário de término da tarde deve ser posterior ao início.`,
          );
          return;
        }
        if (aStart < mEnd && aEnd > mStart) {
          setErrorMessage(`${dayLabel}: o turno da tarde não pode sobrepor o turno da manhã.`);
          return;
        }
        blocks.push({
          dayOfWeek: day.dayOfWeek,
          startTime: day.afternoonStart,
          endTime: day.afternoonEnd,
          slotDurationMinutes,
          roomId: roomId.length > 0 ? roomId : null,
          specialtyId: defaultSpecId,
        });
      }
    }

    setIsSaving(true);
    try {
      const response = await apiFetch("/api/v1/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          professionalId: selectedProfessionalId,
          blocks,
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
          response.status === 403
            ? "Apenas recepção e administração podem configurar horários."
            : "Não foi possível salvar a grade de horários.",
        );
        setErrorMessage(parsedErr.message);
        return;
      }

      onSaved(prof?.displayName ?? "Profissional");
      onClose();
    } catch {
      setErrorMessage("Erro de conexão ao salvar os horários.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCreateBlock(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isCreatingBlock || deletingBlockId !== null) {
      return;
    }

    setBlocksError(null);
    setBlocksSuccess(null);

    const trimmedReason = blockReason.trim();
    if (trimmedReason.length === 0) {
      setBlocksError("Informe o motivo do bloqueio (ex.: Feriado Nacional, Férias).");
      return;
    }
    if (blockStartDate.length !== 10 || blockEndDate.length !== 10) {
      setBlocksError("Informe datas válidas de início e término.");
      return;
    }
    if (blockEndDate < blockStartDate) {
      setBlocksError("A data final deve ser igual ou posterior à data inicial.");
      return;
    }
    if (!blockAllDay) {
      const startMin = toMinutes(blockStartTime);
      const endMin = toMinutes(blockEndTime);
      if (startMin < 0 || endMin < 0 || endMin <= startMin) {
        setBlocksError("O horário de término deve ser posterior ao horário de início.");
        return;
      }
    }

    setIsCreatingBlock(true);
    try {
      const response = await apiFetch("/api/v1/schedule-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          professionalId: blockScopeProfessionalId.length > 0 ? blockScopeProfessionalId : null,
          startDate: blockStartDate,
          endDate: blockEndDate,
          startTime: blockAllDay ? null : blockStartTime,
          endTime: blockAllDay ? null : blockEndTime,
          blockType,
          reason: trimmedReason,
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
          response.status === 403
            ? "Apenas recepção e administração podem cadastrar bloqueios."
            : "Não foi possível adicionar o bloqueio.",
        );
        setBlocksError(parsedErr.message);
        return;
      }

      const scopeLabel =
        blockScopeProfessionalId.length > 0
          ? (catalog.professionals.find((p) => p.id === blockScopeProfessionalId)?.displayName ??
            "Profissional")
          : "Toda a Clínica";

      setBlockReason("");
      setBlocksSuccess(
        `Bloqueio registrado para ${scopeLabel} (${formatBlockDateRange(blockStartDate, blockEndDate)}).`,
      );
      await loadCalendarBlocks();
      onSaved(scopeLabel, `Bloqueio de agenda adicionado (${scopeLabel}).`);
    } catch {
      setBlocksError("Erro de conexão ao salvar o bloqueio.");
    } finally {
      setIsCreatingBlock(false);
    }
  }

  async function handleDeleteBlock(block: CalendarBlockItemDto): Promise<void> {
    if (deletingBlockId !== null || isCreatingBlock) {
      return;
    }

    setBlocksError(null);
    setBlocksSuccess(null);
    setDeletingBlockId(block.id);

    try {
      const response = await apiFetch(`/api/v1/schedule-blocks/${block.id}`, {
        method: "DELETE",
        credentials: "same-origin",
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
          response.status === 403
            ? "Apenas recepção e administração podem remover bloqueios."
            : "Não foi possível remover o bloqueio.",
        );
        setBlocksError(parsedErr.message);
        return;
      }

      setCalendarBlocks((prev) => prev.filter((item) => item.id !== block.id));
      setBlocksSuccess(`Bloqueio "${block.reason}" removido.`);
      onSaved(block.professionalName, `Bloqueio "${block.reason}" removido.`);
    } catch {
      setBlocksError("Erro de conexão ao remover o bloqueio.");
    } finally {
      setDeletingBlockId(null);
    }
  }

  const enabledDaysCount = days.filter((d) => d.enabled).length;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!isBusy) {
          onClose();
        }
      }}
      onPointerDown={(event) => {
        const dialog = dialogRef.current;
        pointerDownOnBackdropRef.current =
          !isBusy && dialog !== null && isBackdropPointerEvent(event, dialog);
      }}
      onClick={(event) => {
        const dialog = dialogRef.current;
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (
          startedOnBackdrop &&
          !isBusy &&
          dialog !== null &&
          isBackdropPointerEvent(event, dialog)
        ) {
          onClose();
        }
      }}
      className="m-auto max-h-[92vh] w-[calc(100%-1.5rem)] max-w-3xl flex-col overflow-hidden overscroll-contain rounded-2xl border border-[#C3E7EC] bg-white p-0 text-[#263547] shadow-xl open:flex sm:w-[calc(100%-2rem)] backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-slate-900/50 backdrop:backdrop-blur-[1px]"
    >
      {isOpen ? (
        <>
          {/* Header + 2-Tab Navigation */}
          <div className="border-b border-[#C3E7EC] bg-[#E6F6F8]/70 px-5 pt-3.5 pb-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#C3E7EC] bg-white">
                  <ClockIcon />
                </span>
                <div>
                  <h2 id={titleId} className="text-base font-bold text-[#263547]">
                    Configurar Horários e Bloqueios
                  </h2>
                  <p className="text-xs text-slate-600">
                    {activeTab === "weekly"
                      ? "Defina os dias, turnos e duração padrão das consultas de cada profissional."
                      : "Cadastre feriados da clínica, férias ou bloqueios pontuais de agenda."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                aria-label="Fechar configuração de horários"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547] disabled:opacity-50"
              >
                <CloseIcon />
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Seções de configuração de agenda"
              className="mt-3 inline-flex rounded-lg border border-[#C3E7EC] bg-white/80 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "weekly"}
                onClick={() => setActiveTab("weekly")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                  activeTab === "weekly"
                    ? "bg-[#263547] text-white shadow-2xs"
                    : "text-[#263547] hover:bg-[#E6F6F8]/70"
                }`}
              >
                <span>Horários Semanais</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "blocks"}
                onClick={() => setActiveTab("blocks")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                  activeTab === "blocks"
                    ? "bg-[#263547] text-white shadow-2xs"
                    : "text-[#263547] hover:bg-[#E6F6F8]/70"
                }`}
              >
                <CalendarOffIcon />
                <span>Bloqueios e Feriados</span>
                {calendarBlocks.length > 0 && (
                  <span
                    className={`inline-flex items-center rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                      activeTab === "blocks"
                        ? "bg-white/20 text-white"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {calendarBlocks.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {activeTab === "weekly" ? (
            <form
              onSubmit={(event) => {
                void handleSubmit(event);
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="space-y-4 overflow-y-auto overscroll-contain p-5">
                {errorMessage !== null && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                  >
                    {errorMessage}
                  </div>
                )}

                {/* Top controls: Professional + Duration + Room */}
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="schedule-professional"
                      className="mb-1 block text-xs font-semibold text-[#263547]"
                    >
                      Profissional
                    </label>
                    <select
                      id="schedule-professional"
                      value={selectedProfessionalId}
                      onChange={(event) => setSelectedProfessionalId(event.target.value)}
                      disabled={isSaving}
                      className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                    >
                      {catalog.professionals.map((prof) => (
                        <option key={prof.id} value={prof.id}>
                          {prof.displayName} ({prof.councilType} {prof.councilNumber})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor="schedule-duration"
                      className="mb-1 block text-xs font-semibold text-[#263547]"
                    >
                      Duração da consulta
                    </label>
                    <select
                      id="schedule-duration"
                      value={slotDurationMinutes}
                      onChange={(event) => setSlotDurationMinutes(Number(event.target.value))}
                      disabled={isLoading || isSaving}
                      className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                    >
                      {SLOT_DURATION_OPTIONS.map((mins) => (
                        <option key={mins} value={mins}>
                          {mins} min
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="schedule-room"
                      className="mb-1 block text-xs font-semibold text-[#263547]"
                    >
                      Consultório
                    </label>
                    <select
                      id="schedule-room"
                      value={roomId}
                      onChange={(event) => setRoomId(event.target.value)}
                      disabled={isLoading || isSaving}
                      className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                    >
                      <option value="">Padrão do profissional</option>
                      {catalog.rooms.map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.namePt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Quick presets bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/45 px-3 py-2">
                  <span className="text-xs font-semibold text-[#263547]">Atalhos rápidos:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isLoading || isSaving}
                      onClick={() => applyPreset("full_weekdays")}
                      className="inline-flex h-7 items-center rounded-lg border border-[#C3E7EC] bg-white px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:border-[#1E7A84] hover:bg-[#E6F6F8] disabled:opacity-50"
                    >
                      Seg a Sex (08h–12h / 14h–18h)
                    </button>
                    <button
                      type="button"
                      disabled={isLoading || isSaving}
                      onClick={() => applyPreset("morning_weekdays")}
                      className="inline-flex h-7 items-center rounded-lg border border-[#C3E7EC] bg-white px-2.5 text-xs font-semibold text-[#263547] transition-colors hover:border-[#1E7A84] hover:bg-[#E6F6F8] disabled:opacity-50"
                    >
                      Somente Manhã (08h–12h)
                    </button>
                    <button
                      type="button"
                      disabled={isLoading || isSaving}
                      onClick={() => applyPreset("clear")}
                      className="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                {!isLoading && !hasConfiguredBlocks && enabledDaysCount === 0 && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
                    Este profissional ainda usa a grade padrão da clínica (08h–12h e 14h–17h30).
                    Marque os dias abaixo ou clique em um atalho para personalizar.
                  </p>
                )}

                {/* Weekday rows */}
                {isLoading ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-sm text-slate-500">
                    Carregando grade semanal...
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                    {WEEKDAYS_ORDERED.map((weekday) => {
                      const row = days.find((d) => d.dayOfWeek === weekday.dayOfWeek);
                      if (row === undefined) {
                        return null;
                      }

                      return (
                        <div
                          key={weekday.dayOfWeek}
                          className={`flex flex-col gap-2 px-3.5 py-2.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                            row.enabled ? "bg-white" : "bg-slate-50/60"
                          }`}
                        >
                          <label className="flex min-w-36 cursor-pointer items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={row.enabled}
                              disabled={isSaving}
                              onChange={(event) =>
                                updateDay(weekday.dayOfWeek, (curr) => ({
                                  ...curr,
                                  enabled: event.target.checked,
                                }))
                              }
                              className="h-4 w-4 rounded border-slate-300 text-[#1E7A84] focus:ring-[#1E7A84]"
                            />
                            <span
                              className={`text-sm font-semibold ${
                                row.enabled ? "text-[#263547]" : "text-slate-500"
                              }`}
                            >
                              {weekday.label}
                            </span>
                          </label>

                          {row.enabled ? (
                            <div className="flex flex-wrap items-center gap-2">
                              {/* Morning shift */}
                              <div className="flex items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/40 px-2 py-1">
                                <span className="text-[11px] font-semibold text-[#1E7A84]">
                                  Manhã
                                </span>
                                <input
                                  type="time"
                                  aria-label={`${weekday.label} início manhã`}
                                  value={row.morningStart}
                                  disabled={isSaving}
                                  onChange={(event) =>
                                    updateDay(weekday.dayOfWeek, (curr) => ({
                                      ...curr,
                                      morningStart: event.target.value,
                                    }))
                                  }
                                  className="h-7 rounded border border-slate-300 bg-white px-1.5 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                                />
                                <span className="text-xs text-slate-500">–</span>
                                <input
                                  type="time"
                                  aria-label={`${weekday.label} término manhã`}
                                  value={row.morningEnd}
                                  disabled={isSaving}
                                  onChange={(event) =>
                                    updateDay(weekday.dayOfWeek, (curr) => ({
                                      ...curr,
                                      morningEnd: event.target.value,
                                    }))
                                  }
                                  className="h-7 rounded border border-slate-300 bg-white px-1.5 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                                />
                              </div>

                              {/* Afternoon shift */}
                              {row.hasAfternoon ? (
                                <div className="flex items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/40 px-2 py-1">
                                  <span className="text-[11px] font-semibold text-[#1E7A84]">
                                    Tarde
                                  </span>
                                  <input
                                    type="time"
                                    aria-label={`${weekday.label} início tarde`}
                                    value={row.afternoonStart}
                                    disabled={isSaving}
                                    onChange={(event) =>
                                      updateDay(weekday.dayOfWeek, (curr) => ({
                                        ...curr,
                                        afternoonStart: event.target.value,
                                      }))
                                    }
                                    className="h-7 rounded border border-slate-300 bg-white px-1.5 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                                  />
                                  <span className="text-xs text-slate-500">–</span>
                                  <input
                                    type="time"
                                    aria-label={`${weekday.label} término tarde`}
                                    value={row.afternoonEnd}
                                    disabled={isSaving}
                                    onChange={(event) =>
                                      updateDay(weekday.dayOfWeek, (curr) => ({
                                        ...curr,
                                        afternoonEnd: event.target.value,
                                      }))
                                    }
                                    className="h-7 rounded border border-slate-300 bg-white px-1.5 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() =>
                                      updateDay(weekday.dayOfWeek, (curr) => ({
                                        ...curr,
                                        hasAfternoon: false,
                                      }))
                                    }
                                    title="Remover turno da tarde"
                                    className="ml-0.5 rounded px-1 text-xs font-semibold text-slate-500 hover:bg-red-50 hover:text-red-700"
                                  >
                                    ×
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() =>
                                    updateDay(weekday.dayOfWeek, (curr) => ({
                                      ...curr,
                                      hasAfternoon: true,
                                    }))
                                  }
                                  className="inline-flex h-8 items-center rounded-lg border border-dashed border-[#9ED8DF] bg-white px-2.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8]"
                                >
                                  + Turno da Tarde
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">Não atende</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C3E7EC] bg-slate-50/70 px-5 py-3">
                <span className="text-xs tabular-nums text-slate-600">
                  {enabledDaysCount === 0
                    ? "Nenhum dia ativo (usará grade padrão ao salvar vazio)"
                    : `${enabledDaysCount} ${enabledDaysCount === 1 ? "dia configurado" : "dias configurados"} • ${slotDurationMinutes} min por consulta`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSaving}
                    className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isLoading || isSaving}
                    className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isSaving ? "Salvando..." : "Salvar Horários"}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="space-y-4 overflow-y-auto overscroll-contain p-5">
                {blocksError !== null && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    {blocksError}
                  </div>
                )}
                {blocksSuccess !== null && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                  >
                    {blocksSuccess}
                  </div>
                )}

                {/* Compact Block Creation Form */}
                <form
                  onSubmit={(event) => {
                    void handleCreateBlock(event);
                  }}
                  className="space-y-3 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3.5"
                >
                  <div className="grid gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="block-scope-professional"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Aplicar a
                      </label>
                      <select
                        id="block-scope-professional"
                        value={blockScopeProfessionalId}
                        onChange={(event) => setBlockScopeProfessionalId(event.target.value)}
                        disabled={isCreatingBlock}
                        className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      >
                        <option value="">Toda a Clínica (Feriado)</option>
                        {catalog.professionals.map((prof) => (
                          <option key={prof.id} value={prof.id}>
                            {prof.displayName} ({prof.councilType} {prof.councilNumber})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label
                        htmlFor="block-type"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Tipo
                      </label>
                      <select
                        id="block-type"
                        value={blockType}
                        onChange={(event) => {
                          const next = event.target.value;
                          if ((SCHEDULE_BLOCK_TYPES as readonly string[]).includes(next)) {
                            setBlockType(next as ScheduleBlockType);
                          }
                        }}
                        disabled={isCreatingBlock}
                        className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      >
                        {SCHEDULE_BLOCK_TYPES.map((typeOption) => (
                          <option key={typeOption} value={typeOption}>
                            {SCHEDULE_BLOCK_TYPE_LABELS[typeOption]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="block-start-date"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Data início
                      </label>
                      <input
                        id="block-start-date"
                        type="date"
                        value={blockStartDate}
                        disabled={isCreatingBlock}
                        onChange={(event) => {
                          const nextStart = event.target.value;
                          setBlockStartDate(nextStart);
                          if (nextStart.length === 10 && blockEndDate < nextStart) {
                            setBlockEndDate(nextStart);
                          }
                        }}
                        className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="block-end-date"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Data fim
                      </label>
                      <input
                        id="block-end-date"
                        type="date"
                        value={blockEndDate}
                        min={blockStartDate}
                        disabled={isCreatingBlock}
                        onChange={(event) => setBlockEndDate(event.target.value)}
                        className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>
                  </div>

                  <div className="grid items-end gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-3">
                      <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#C3E7EC] bg-white px-3 text-xs font-semibold text-[#263547]">
                        <input
                          type="checkbox"
                          checked={blockAllDay}
                          disabled={isCreatingBlock}
                          onChange={(event) => setBlockAllDay(event.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-[#1E7A84] focus:ring-[#1E7A84]"
                        />
                        <span>Dia inteiro</span>
                      </label>
                    </div>

                    {!blockAllDay && (
                      <>
                        <div className="sm:col-span-2">
                          <label
                            htmlFor="block-start-time"
                            className="mb-1 block text-xs font-semibold text-[#263547]"
                          >
                            Hora início
                          </label>
                          <input
                            id="block-start-time"
                            type="time"
                            value={blockStartTime}
                            disabled={isCreatingBlock}
                            onChange={(event) => setBlockStartTime(event.target.value)}
                            className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label
                            htmlFor="block-end-time"
                            className="mb-1 block text-xs font-semibold text-[#263547]"
                          >
                            Hora fim
                          </label>
                          <input
                            id="block-end-time"
                            type="time"
                            value={blockEndTime}
                            disabled={isCreatingBlock}
                            onChange={(event) => setBlockEndTime(event.target.value)}
                            className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none"
                          />
                        </div>
                      </>
                    )}

                    <div className={blockAllDay ? "sm:col-span-6" : "sm:col-span-5"}>
                      <label
                        htmlFor="block-reason"
                        className="mb-1 block text-xs font-semibold text-[#263547]"
                      >
                        Motivo
                      </label>
                      <input
                        id="block-reason"
                        type="text"
                        maxLength={200}
                        placeholder="Ex.: Feriado Nacional, Férias, Congresso médico"
                        value={blockReason}
                        disabled={isCreatingBlock}
                        onChange={(event) => setBlockReason(event.target.value)}
                        className="block h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-[#263547] placeholder:text-slate-500 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div
                      className={
                        blockAllDay ? "sm:col-span-3" : "sm:col-span-12 sm:flex sm:justify-end"
                      }
                    >
                      <button
                        type="submit"
                        disabled={isCreatingBlock}
                        className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-[#1E7A84] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#17626A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#263547] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                      >
                        {isCreatingBlock ? "Adicionando..." : "Adicionar Bloqueio"}
                      </button>
                    </div>
                  </div>
                </form>

                {/* Active & Upcoming Blocks List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[#263547]">Bloqueios ativos e futuros</h3>
                    <span className="text-[11px] font-medium tabular-nums text-slate-500">
                      {calendarBlocks.length}{" "}
                      {calendarBlocks.length === 1 ? "bloqueio" : "bloqueios"}
                    </span>
                  </div>

                  {isLoadingBlocks ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-xs text-slate-500">
                      Carregando bloqueios e feriados...
                    </div>
                  ) : calendarBlocks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-slate-50/50 px-4 py-7 text-center">
                      <p className="text-xs font-semibold text-[#263547]">
                        Nenhum bloqueio ativo ou futuro cadastrado.
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Adicione feriados da clínica, férias ou indisponibilidades pontuais acima.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                      {calendarBlocks.map((block) => {
                        const isClinicWide = block.professionalId === null;
                        const isDeleting = deletingBlockId === block.id;
                        return (
                          <div
                            key={block.id}
                            className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    isClinicWide
                                      ? "border-[#9ED8DF] bg-[#E6F6F8] text-[#1E7A84]"
                                      : "border-slate-200 bg-slate-100 text-[#263547]"
                                  }`}
                                >
                                  {block.professionalName}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${SCHEDULE_BLOCK_TYPE_STYLES[block.blockType]}`}
                                >
                                  {SCHEDULE_BLOCK_TYPE_LABELS[block.blockType]}
                                </span>
                                <span className="text-xs font-semibold tabular-nums text-[#263547]">
                                  {formatBlockDateRange(block.startDate, block.endDate)}
                                </span>
                                <span className="text-[11px] font-medium tabular-nums text-slate-500">
                                  • {formatBlockTimeWindow(block.startTime, block.endTime)}
                                </span>
                              </div>
                              <p className="truncate text-xs text-slate-600">{block.reason}</p>
                            </div>

                            <button
                              type="button"
                              disabled={isDeleting || isCreatingBlock}
                              onClick={() => {
                                void handleDeleteBlock(block);
                              }}
                              className="inline-flex h-7 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isDeleting ? "Removendo..." : "Remover"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Footer for Blocks Tab */}
              <div className="flex items-center justify-between gap-2 border-t border-[#C3E7EC] bg-slate-50/70 px-5 py-3">
                <span className="text-xs text-slate-600">
                  Bloqueios atualizam imediatamente a Grade do Dia, Semana e Agendamento Rápido.
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isBusy}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#E6F6F8] disabled:opacity-50"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </dialog>
  );
}
