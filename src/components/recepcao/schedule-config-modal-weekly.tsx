"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { TimeField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import { parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

const SLOT_DURATION_OPTIONS = [15, 20, 30, 45, 60] as const;

const WEEKDAYS: readonly { readonly dayOfWeek: number; readonly label: string }[] = [
  { dayOfWeek: 1, label: "Segunda-feira" },
  { dayOfWeek: 2, label: "Terça-feira" },
  { dayOfWeek: 3, label: "Quarta-feira" },
  { dayOfWeek: 4, label: "Quinta-feira" },
  { dayOfWeek: 5, label: "Sexta-feira" },
  { dayOfWeek: 6, label: "Sábado" },
  { dayOfWeek: 0, label: "Domingo" },
];

const listSchedulesResponseSchema = z.object({
  data: z.array(
    z.object({
      dayOfWeek: z.number(),
      startTime: z.string(),
      endTime: z.string(),
      slotDurationMinutes: z.number(),
      roomId: z.string().nullable(),
    }),
  ),
});

interface DayDraft {
  readonly dayOfWeek: number;
  readonly enabled: boolean;
  readonly morningStart: string;
  readonly morningEnd: string;
  readonly hasAfternoon: boolean;
  readonly afternoonStart: string;
  readonly afternoonEnd: string;
}

type Preset = "full_weekdays" | "morning_weekdays" | "clear";

function dayDraft(dayOfWeek: number, enabled = false, hasAfternoon = false): DayDraft {
  return {
    dayOfWeek,
    enabled,
    morningStart: "08:00",
    morningEnd: "12:00",
    hasAfternoon,
    afternoonStart: "14:00",
    afternoonEnd: "18:00",
  };
}

function presetWeek(preset: Preset): DayDraft[] {
  return WEEKDAYS.map(({ dayOfWeek }) => {
    const weekday = dayOfWeek >= 1 && dayOfWeek <= 5;
    if (preset === "clear") return dayDraft(dayOfWeek);
    return dayDraft(dayOfWeek, weekday, preset === "full_weekdays" && weekday);
  });
}

function toMinutes(hhMm: string): number {
  const [hours, minutes] = hhMm.split(":").map(Number);
  if (hours === undefined || minutes === undefined || Number.isNaN(hours + minutes)) return -1;
  return hours * 60 + minutes;
}

/** The weekly hours of the selected professional, kept while the dialog switches tabs. */
export function useWeeklySchedule(catalog: ClinicCatalogDto, initialProfessionalId: string) {
  const [professionalId, setProfessionalId] = useState(initialProfessionalId);
  const [slotDuration, setSlotDuration] = useState(30);
  const [roomId, setRoomId] = useState("");
  const [days, setDays] = useState<readonly DayDraft[]>(() => presetWeek("clear"));
  const [hasSavedSchedule, setHasSavedSchedule] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (profId: string) => {
      if (profId.length === 0) return;
      setIsLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ professionalId: profId });
        const response = await apiFetch(`/api/v1/schedules?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        const rawBody: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          setLoadError(
            parseApiError(rawBody, "Não foi possível carregar os horários deste profissional.")
              .message,
          );
          return;
        }
        const parsed = listSchedulesResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setLoadError("Não foi possível ler os horários deste profissional.");
          return;
        }
        const blocks = parsed.data.data;
        const defaultRoom = catalog.professionals.find((p) => p.id === profId)?.defaultRoomId;
        setHasSavedSchedule(blocks.length > 0);
        setSlotDuration(blocks[0]?.slotDurationMinutes ?? 30);
        setRoomId(blocks[0]?.roomId ?? defaultRoom ?? "");
        setDays(
          WEEKDAYS.map(({ dayOfWeek }) => {
            const [first, second] = blocks
              .filter((block) => block.dayOfWeek === dayOfWeek)
              .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
            if (first === undefined) return dayDraft(dayOfWeek);
            return {
              dayOfWeek,
              enabled: true,
              morningStart: first.startTime.slice(0, 5),
              morningEnd: first.endTime.slice(0, 5),
              hasAfternoon: second !== undefined,
              afternoonStart: second?.startTime.slice(0, 5) ?? "14:00",
              afternoonEnd: second?.endTime.slice(0, 5) ?? "18:00",
            };
          }),
        );
      } catch {
        setLoadError("Não foi possível falar com o servidor. Verifique a conexão.");
      } finally {
        setIsLoading(false);
      }
    },
    [catalog.professionals],
  );

  useEffect(() => {
    void load(professionalId);
  }, [load, professionalId]);

  return {
    professionalId,
    setProfessionalId,
    slotDuration,
    setSlotDuration,
    roomId,
    setRoomId,
    days,
    setDays,
    hasSavedSchedule,
    isLoading,
    loadError,
  };
}

export type WeeklySchedule = ReturnType<typeof useWeeklySchedule>;

const END_BEFORE_START = "O término deve ser depois do início.";

/** The name of a shift's time input: the Form marks and focuses it by this name. */
function shiftName(dayOfWeek: number, shift: "morning" | "afternoon", edge: "Start" | "End") {
  return `${dayOfWeek}.${shift}${edge}`;
}

/** The blocks `POST /api/v1/schedules` takes, or every problem of the draft by input name. */
function toBlocks(
  schedule: WeeklySchedule,
  specialtyId: string | null,
): { readonly errors: FormErrors } | { readonly blocks: readonly Record<string, unknown>[] } {
  const blocks: Record<string, unknown>[] = [];
  const errors: Record<string, string> = {};
  const room = schedule.roomId.length > 0 ? schedule.roomId : null;
  for (const day of schedule.days) {
    if (!day.enabled) continue;
    const mStart = toMinutes(day.morningStart);
    const mEnd = toMinutes(day.morningEnd);
    if (mStart < 0 || mEnd <= mStart) {
      errors[shiftName(day.dayOfWeek, "morning", "End")] = END_BEFORE_START;
      continue;
    }
    const shared = {
      dayOfWeek: day.dayOfWeek,
      slotDurationMinutes: schedule.slotDuration,
      roomId: room,
      specialtyId,
    };
    blocks.push({ ...shared, startTime: day.morningStart, endTime: day.morningEnd });
    if (!day.hasAfternoon) continue;
    const aStart = toMinutes(day.afternoonStart);
    const aEnd = toMinutes(day.afternoonEnd);
    if (aStart < 0 || aEnd <= aStart) {
      errors[shiftName(day.dayOfWeek, "afternoon", "End")] = END_BEFORE_START;
    } else if (aStart < mEnd && aEnd > mStart) {
      errors[shiftName(day.dayOfWeek, "afternoon", "Start")] =
        "A tarde começa antes de a manhã terminar: os dois turnos não podem se sobrepor.";
    } else {
      blocks.push({ ...shared, startTime: day.afternoonStart, endTime: day.afternoonEnd });
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { blocks };
}

const TIME_INPUT =
  "h-8 rounded-md border border-neutral-300 bg-white px-2 text-sm tabular-nums text-neutral-900 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11 " +
  "aria-[invalid=true]:border-danger-600 aria-[invalid=true]:bg-danger-bg";

function ShiftInputs({
  label,
  dayLabel,
  startName,
  endName,
  errors,
  start,
  end,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly dayLabel: string;
  readonly startName: string;
  readonly endName: string;
  /** The form's errors: an input named in them is marked invalid. */
  readonly errors: FormErrors;
  readonly start: string;
  readonly end: string;
  readonly disabled: boolean;
  readonly onChange: (start: string, end: string) => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="w-12 text-xs text-neutral-600">{label}</span>
      <TimeField
        name={startName}
        aria-label={`${dayLabel}, ${label.toLowerCase()}: início`}
        aria-invalid={errors[startName] === undefined ? undefined : true}
        value={start}
        disabled={disabled}
        onValueChange={(nextValue) => onChange(nextValue, end)}
        className={TIME_INPUT}
      />
      <span aria-hidden="true" className="text-neutral-500">
        –
      </span>
      <TimeField
        name={endName}
        aria-label={`${dayLabel}, ${label.toLowerCase()}: término`}
        aria-invalid={errors[endName] === undefined ? undefined : true}
        value={end}
        disabled={disabled}
        onValueChange={(nextValue) => onChange(start, nextValue)}
        className={TIME_INPUT}
      />
    </span>
  );
}

interface WeeklyPanelProps {
  readonly catalog: ClinicCatalogDto;
  readonly schedule: WeeklySchedule;
  readonly onClose: () => void;
  readonly onSaved: (professionalName: string) => void;
  readonly onBusyChange: (busy: boolean) => void;
}

/** Days, shifts, consultation length and room of one professional. */
export function WeeklySchedulePanel({
  catalog,
  schedule,
  onClose,
  onSaved,
  onBusyChange,
}: WeeklyPanelProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const disabled = saving || schedule.isLoading;
  const enabledCount = schedule.days.filter((day) => day.enabled).length;

  function update(dayOfWeek: number, patch: Partial<DayDraft>): void {
    schedule.setDays((prev) =>
      prev.map((day) => (day.dayOfWeek === dayOfWeek ? { ...day, ...patch } : day)),
    );
  }

  async function save(): Promise<void> {
    if (saving || schedule.professionalId.length === 0) return;
    const prof = catalog.professionals.find((item) => item.id === schedule.professionalId);
    const result = toBlocks(schedule, prof?.specialtyIds[0] ?? null);
    setError(null);
    if ("errors" in result) {
      setFieldErrors(result.errors);
      return;
    }
    setFieldErrors({});
    setSaving(true);
    onBusyChange(true);
    try {
      const response = await apiFetch("/api/v1/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ professionalId: schedule.professionalId, blocks: result.blocks }),
      });
      if (!response.ok) {
        const rawBody: unknown = await response.json().catch(() => null);
        setError(
          parseApiError(
            rawBody,
            response.status === 403
              ? "Apenas recepção e administração podem configurar horários."
              : "Não foi possível salvar os horários.",
          ).message,
        );
        return;
      }
      onSaved(prof?.displayName ?? "Profissional");
      onClose();
    } catch {
      setError("Não foi possível falar com o servidor. Verifique a conexão e tente de novo.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  return (
    <Form
      aria-label="Horários da semana"
      errors={fieldErrors}
      error={error}
      onSubmit={save}
      className="flex flex-col gap-4 pt-4"
    >
      {schedule.loadError === null ? null : (
        <InlineAlert tone="error">{schedule.loadError}</InlineAlert>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Profissional">
          {(control) => (
            <select
              {...control}
              data-autofocus
              value={schedule.professionalId}
              disabled={saving}
              onChange={(event) => schedule.setProfessionalId(event.target.value)}
            >
              {catalog.professionals.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.displayName} ({prof.councilType} {prof.councilNumber})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Duração da consulta">
          {(control) => (
            <select
              {...control}
              value={schedule.slotDuration}
              disabled={disabled}
              onChange={(event) => schedule.setSlotDuration(Number(event.target.value))}
            >
              {SLOT_DURATION_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} min
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Consultório">
          {(control) => (
            <select
              {...control}
              value={schedule.roomId}
              disabled={disabled}
              onChange={(event) => schedule.setRoomId(event.target.value)}
            >
              <option value="">Padrão do profissional</option>
              {catalog.rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.namePt}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-neutral-600">Preencher com:</span>
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => schedule.setDays(presetWeek("full_weekdays"))}
        >
          Seg a sex, 08h–12h e 14h–18h
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => schedule.setDays(presetWeek("morning_weekdays"))}
        >
          Seg a sex, só manhã
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => schedule.setDays(presetWeek("clear"))}
        >
          Limpar
        </Button>
      </div>

      {!schedule.isLoading && !schedule.hasSavedSchedule && enabledCount === 0 ? (
        <InlineAlert tone="info">
          Este profissional usa a grade padrão da clínica (08h–12h e 14h–17h30). Marque os dias
          abaixo para personalizar.
        </InlineAlert>
      ) : null}

      {schedule.isLoading ? (
        <LoadingState label="Carregando os horários" rows={6} />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
          {WEEKDAYS.map((weekday) => {
            const day = schedule.days.find((item) => item.dayOfWeek === weekday.dayOfWeek);
            if (day === undefined) return null;
            return (
              <li
                key={weekday.dayOfWeek}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5"
              >
                <label className="flex min-w-36 items-center gap-2 text-sm font-medium text-neutral-900">
                  <input
                    type="checkbox"
                    checked={day.enabled}
                    disabled={saving}
                    onChange={(event) =>
                      update(weekday.dayOfWeek, { enabled: event.target.checked })
                    }
                    className="h-4 w-4 rounded-md border-neutral-300 accent-primary-600"
                  />
                  {weekday.label}
                </label>
                {day.enabled ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <ShiftInputs
                      label="Manhã"
                      dayLabel={weekday.label}
                      startName={shiftName(weekday.dayOfWeek, "morning", "Start")}
                      endName={shiftName(weekday.dayOfWeek, "morning", "End")}
                      errors={fieldErrors}
                      start={day.morningStart}
                      end={day.morningEnd}
                      disabled={saving}
                      onChange={(start, end) =>
                        update(weekday.dayOfWeek, { morningStart: start, morningEnd: end })
                      }
                    />
                    {day.hasAfternoon ? (
                      <span className="inline-flex items-center gap-1">
                        <ShiftInputs
                          label="Tarde"
                          dayLabel={weekday.label}
                          startName={shiftName(weekday.dayOfWeek, "afternoon", "Start")}
                          endName={shiftName(weekday.dayOfWeek, "afternoon", "End")}
                          errors={fieldErrors}
                          start={day.afternoonStart}
                          end={day.afternoonEnd}
                          disabled={saving}
                          onChange={(start, end) =>
                            update(weekday.dayOfWeek, { afternoonStart: start, afternoonEnd: end })
                          }
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={saving}
                          aria-label={`Remover a tarde de ${weekday.label}`}
                          onClick={() => update(weekday.dayOfWeek, { hasAfternoon: false })}
                        >
                          Remover
                        </Button>
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={saving}
                        onClick={() => update(weekday.dayOfWeek, { hasAfternoon: true })}
                      >
                        Adicionar tarde
                      </Button>
                    )}
                  </div>
                ) : (
                  <span className="text-sm text-neutral-600">Não atende</span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-3">
        <p className="text-sm tabular-nums text-neutral-600">
          {enabledCount === 0
            ? "Nenhum dia marcado: vale a grade padrão."
            : `${enabledCount} ${enabledCount === 1 ? "dia" : "dias"} · ${schedule.slotDuration} min por consulta`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={saving} disabled={schedule.isLoading}>
            Salvar horários
          </Button>
        </div>
      </div>
    </Form>
  );
}
