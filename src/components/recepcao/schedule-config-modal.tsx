"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

export interface ScheduleConfigModalProps {
  readonly isOpen: boolean;
  readonly catalog: ClinicCatalogDto;
  readonly initialProfessionalId?: string | undefined;
  readonly onClose: () => void;
  readonly onSaved: (professionalName: string) => void;
}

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

export function ScheduleConfigModal({
  isOpen,
  catalog,
  initialProfessionalId,
  onClose,
  onSaved,
}: ScheduleConfigModalProps) {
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

  // Sync professional when modal opens with a specific doctor pre-selected
  useEffect(() => {
    if (!isOpen) {
      return;
    }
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

  // Close on Escape
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape" && !isSaving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  const loadProfessionalSchedule = useCallback(
    async (profId: string) => {
      if (profId.length === 0) {
        return;
      }
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const params = new URLSearchParams({ professionalId: profId });
        const response = await fetch(`/api/v1/schedules?${params.toString()}`, {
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

  if (!isOpen) {
    return null;
  }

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
    setDays((prev) =>
      prev.map((row) => (row.dayOfWeek === dayOfWeek ? updater(row) : row)),
    );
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

      const dayLabel =
        WEEKDAYS_ORDERED.find((w) => w.dayOfWeek === day.dayOfWeek)?.label ?? "Dia";
      const mStart = toMinutes(day.morningStart);
      const mEnd = toMinutes(day.morningEnd);

      if (mStart < 0 || mEnd < 0 || mEnd <= mStart) {
        setErrorMessage(
          `${dayLabel}: o horário de término da manhã deve ser posterior ao início.`,
        );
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
          setErrorMessage(
            `${dayLabel}: o turno da tarde não pode sobrepor o turno da manhã.`,
          );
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
      const response = await fetch("/api/v1/schedules", {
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

  const enabledDaysCount = days.filter((d) => d.enabled).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-config-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 backdrop-blur-[1px]"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/70 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#C3E7EC] bg-white">
              <ClockIcon />
            </span>
            <div>
              <h2
                id="schedule-config-modal-title"
                className="text-base font-bold text-[#263547]"
              >
                Configurar Horários de Atendimento
              </h2>
              <p className="text-xs text-slate-600">
                Defina os dias, turnos e duração padrão das consultas de cada profissional.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Fechar configuração de horários"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
          >
            <CloseIcon />
          </button>
        </div>

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="space-y-4 overflow-y-auto p-5">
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
              <span className="text-xs font-semibold text-[#263547]">
                Atalhos rápidos:
              </span>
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
                            <span className="text-xs text-slate-400">–</span>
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
                              <span className="text-xs text-slate-400">–</span>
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
                        <span className="text-xs text-slate-400">Não atende</span>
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
      </div>
    </div>
  );
}
