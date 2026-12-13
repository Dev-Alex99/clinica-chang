"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import { formatLongDatePtBr } from "@/lib/format/dates";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
} from "./quick-schedule-modal";
import type { QuickScheduleModalProps } from "./quick-schedule-modal";

const catalogResponseSchema = z.object({
  data: z.object({
    specialties: z.array(z.object({ id: z.string(), namePt: z.string() })),
    professionals: z.array(
      z.object({
        id: z.string(),
        displayName: z.string(),
        councilType: z.string(),
        councilUf: z.string(),
        defaultRoomId: z.string().nullable(),
        specialtyIds: z.array(z.string()),
      }),
    ),
  }),
});

type Catalog = z.infer<typeof catalogResponseSchema>["data"];

const daySlotSchema = z.object({
  startIso: z.string(),
  endIso: z.string(),
  startLabel: z.string(),
  roomId: z.string().nullable(),
  status: z.enum(["FREE", "OCCUPIED", "BLOCKED"]),
  blockedReason: z.string().nullable().optional(),
});

type DaySlot = z.infer<typeof daySlotSchema>;

const daySlotsResponseSchema = z.object({
  data: z.object({
    professionals: z.array(
      z.object({
        professionalName: z.string(),
        defaultRoomId: z.string().nullable(),
        worksToday: z.boolean(),
        hasConfiguredSchedule: z.boolean(),
        blockedReason: z.string().nullable().optional(),
        totalSlots: z.number(),
        freeSlots: z.number(),
        slots: z.array(daySlotSchema),
      }),
    ),
  }),
});

type DayGrid = z.infer<typeof daySlotsResponseSchema>["data"]["professionals"][number];

const apiErrorSchema = z.object({
  error: z.object({ message: z.string().optional() }).optional(),
  detail: z.string().optional(),
});

const QUICK_JUMPS: readonly { readonly label: string; readonly days: number }[] = [
  { label: "Amanhã", days: 1 },
  { label: "+15 dias", days: 15 },
  { label: "+30 dias", days: 30 },
  { label: "+60 dias", days: 60 },
];

const MAX_FORWARD_SCAN_DAYS = 14;
const SERVER_DOWN = "Não foi possível falar com o servidor. Verifique a conexão e tente de novo.";

function apiError(rawBody: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(rawBody);
  if (!parsed.success) return fallback;
  const message = parsed.data.error?.message?.trim() ?? parsed.data.detail?.trim() ?? "";
  return message.length > 0 ? message : fallback;
}

function longDate(iso: string): string {
  return formatLongDatePtBr(new Date(`${iso}T12:00:00-03:00`));
}

async function fetchDayGrid(date: string, professionalId: string): Promise<DayGrid | null> {
  const params = new URLSearchParams({ date, professionalId, mode: "day" });
  const response = await apiFetch(`/api/v1/appointments/slots?${params.toString()}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const rawBody: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? "Sem permissão para ver a agenda deste profissional. Peça à recepção para encaminhar a outro profissional."
        : apiError(rawBody, "Não foi possível consultar os horários disponíveis."),
    );
  }
  const parsed = daySlotsResponseSchema.safeParse(rawBody);
  if (!parsed.success) throw new Error("Não foi possível ler os horários disponíveis.");
  return parsed.data.data.professionals[0] ?? null;
}

function pickProfessional(
  catalog: Catalog,
  professionalId: string | undefined,
  specialtyId: string | undefined,
) {
  return (
    catalog.professionals.find((prof) => prof.id === professionalId) ??
    (specialtyId === undefined
      ? undefined
      : catalog.professionals.find((prof) => prof.specialtyIds.includes(specialtyId))) ??
    catalog.professionals[0]
  );
}

/** The dialog behind QuickScheduleModal: day, professional, specialty and a free time. */
export function QuickScheduleDialog({
  onClose,
  patientId,
  patientName,
  defaultDate,
  defaultProfessionalId,
  defaultSpecialtyId,
  referralId,
  title,
  onScheduled,
}: Omit<QuickScheduleModalProps, "open">) {
  const today = useMemo(() => getTodayBahiaDateString(), []);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [date, setDate] = useState(defaultDate ?? today);
  const [professionalId, setProfessionalId] = useState(defaultProfessionalId ?? "");
  const [specialtyId, setSpecialtyId] = useState(defaultSpecialtyId ?? "");
  const [grid, setGrid] = useState<DayGrid | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedStart, setSelectedStart] = useState<string | null>(null);
  const [encaixe, setEncaixe] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          credentials: "same-origin",
          cache: "no-store",
        });
        const rawBody: unknown = await response.json().catch(() => null);
        if (cancelled) return;
        const parsed = catalogResponseSchema.safeParse(rawBody);
        if (!response.ok || !parsed.success) {
          setError(apiError(rawBody, "Não foi possível carregar os profissionais da clínica."));
          return;
        }
        const loaded = parsed.data.data;
        const prof = pickProfessional(loaded, defaultProfessionalId, defaultSpecialtyId);
        setCatalog(loaded);
        setProfessionalId(prof?.id ?? "");
        setSpecialtyId(
          (defaultSpecialtyId !== undefined &&
          loaded.specialties.some((spec) => spec.id === defaultSpecialtyId)
            ? defaultSpecialtyId
            : undefined) ??
            prof?.specialtyIds[0] ??
            loaded.specialties[0]?.id ??
            "",
        );
      } catch {
        if (!cancelled) setError(SERVER_DOWN);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [defaultProfessionalId, defaultSpecialtyId]);

  const professional = catalog?.professionals.find((prof) => prof.id === professionalId);
  const specialties = useMemo(() => {
    const all = catalog?.specialties ?? [];
    const own = all.filter((spec) => professional?.specialtyIds.includes(spec.id) === true);
    return own.length > 0 ? own : all;
  }, [catalog, professional]);
  const effectiveSpecialtyId = specialties.some((spec) => spec.id === specialtyId)
    ? specialtyId
    : (specialties[0]?.id ?? "");

  const showDay = useCallback((next: DayGrid | null) => {
    setGrid(next);
    setSelectedStart(null);
    setEncaixe(false);
  }, []);

  useEffect(() => {
    if (professionalId.length === 0 || date.length === 0) return;
    let cancelled = false;
    setLoadingSlots(true);
    setScanMessage(null);
    void fetchDayGrid(date, professionalId)
      .then((next) => {
        if (!cancelled) {
          setError(null);
          showDay(next);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          showDay(null);
          setError(caught instanceof Error ? caught.message : SERVER_DOWN);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [date, professionalId, showDay]);

  async function findNextFreeDay(): Promise<void> {
    if (professionalId.length === 0 || scanning) return;
    setScanning(true);
    setScanMessage(null);
    try {
      for (let offset = 1; offset <= MAX_FORWARD_SCAN_DAYS; offset += 1) {
        const candidate = addDaysToIsoDate(date, offset);
        const next = await fetchDayGrid(candidate, professionalId);
        if (next !== null && next.worksToday && next.freeSlots > 0) {
          setDate(candidate);
          return;
        }
      }
      setScanMessage(`Nenhum horário livre nos próximos ${MAX_FORWARD_SCAN_DAYS} dias.`);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : SERVER_DOWN);
    } finally {
      setScanning(false);
    }
  }

  const visibleSlots: readonly DaySlot[] =
    grid === null
      ? []
      : grid.slots.filter((slot) => (encaixe ? slot.status !== "BLOCKED" : slot.status === "FREE"));
  const selected = visibleSlots.find((slot) => slot.startIso === selectedStart) ?? null;

  async function confirm(): Promise<void> {
    if (selected === null || professionalId.length === 0 || effectiveSpecialtyId.length === 0) {
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await apiFetch("/api/v1/appointments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId,
          professionalId,
          specialtyId: effectiveSpecialtyId,
          roomId: selected.roomId ?? grid?.defaultRoomId ?? professional?.defaultRoomId ?? null,
          scheduledStart: selected.startIso,
          scheduledEnd: selected.endIso,
          appointmentType: encaixe ? "WALK_IN" : "FOLLOW_UP",
          ...(encaixe ? { isWalkIn: true, allowOverlap: true } : {}),
          ...(referralId !== undefined && referralId.length > 0 ? { referralId } : {}),
        }),
      });
      if (!response.ok) {
        const rawBody: unknown = await response.json().catch(() => null);
        setError(apiError(rawBody, "Não foi possível confirmar o agendamento."));
        return;
      }
      onScheduled({
        date,
        startLabel: selected.startLabel,
        professionalName: grid?.professionalName ?? professional?.displayName ?? "Profissional",
      });
      onClose();
    } catch {
      setError(SERVER_DOWN);
    } finally {
      setSubmitting(false);
    }
  }

  const blockedReason =
    grid?.blockedReason ??
    grid?.slots.find((slot) => slot.status === "BLOCKED")?.blockedReason ??
    null;
  const hasOccupied = grid?.slots.some((slot) => slot.status === "OCCUPIED") === true;
  const isFull = grid !== null && grid.worksToday && grid.freeSlots === 0 && hasOccupied;
  const noTimes = grid !== null && (!grid.worksToday || (grid.freeSlots === 0 && !hasOccupied));

  const nextDayButton = (
    <Button
      variant="primary"
      loading={scanning}
      onClick={() => {
        void findNextFreeDay();
      }}
    >
      Próximo dia com horário
    </Button>
  );

  return (
    <DialogFrame
      title={title ?? "Agendar horário"}
      description={`Paciente: ${patientName}`}
      onClose={onClose}
      busy={submitting}
      size="lg"
      actions={
        <>
          <p className="mr-auto text-sm tabular-nums text-neutral-600">
            {selected === null
              ? "Escolha um horário livre."
              : `${formatShortDatePtBr(date)} às ${selected.startLabel}${encaixe ? " (encaixe)" : ""}`}
          </p>
          <Button onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={selected === null || effectiveSpecialtyId.length === 0}
            onClick={() => {
              void confirm();
            }}
          >
            {encaixe ? "Confirmar encaixe" : "Confirmar agendamento"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {QUICK_JUMPS.map((jump) => {
            const target = addDaysToIsoDate(today, jump.days);
            return (
              <Button
                key={jump.label}
                size="sm"
                variant={date === target ? "primary" : "secondary"}
                aria-pressed={date === target}
                onClick={() => setDate(target)}
              >
                {jump.label}
              </Button>
            );
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Data">
            {(control) => (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Dia anterior"
                  onClick={() => setDate((prev) => addDaysToIsoDate(prev, -1))}
                >
                  <ChevronLeftIcon />
                </Button>
                <DateField
                  {...control}
                  data-autofocus
                  value={date}
                  onValueChange={(nextValue) => {
                    if (nextValue.length === 10) setDate(nextValue);
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Próximo dia"
                  onClick={() => setDate((prev) => addDaysToIsoDate(prev, 1))}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
          </Field>
          <Field label="Profissional">
            {(control) => (
              <select
                {...control}
                disabled={catalog === null}
                value={professionalId}
                onChange={(event) => setProfessionalId(event.target.value)}
              >
                {catalog === null ? <option value="">Carregando…</option> : null}
                {catalog?.professionals.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.displayName} ({prof.councilType}-{prof.councilUf})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Especialidade">
            {(control) => (
              <select
                {...control}
                disabled={specialties.length === 0}
                value={effectiveSpecialtyId}
                onChange={(event) => setSpecialtyId(event.target.value)}
              >
                {specialties.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.namePt}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}

        <section aria-labelledby="quick-schedule-day" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 id="quick-schedule-day" className="text-sm font-semibold text-neutral-900">
              Horários de {longDate(date)}
            </h3>
            {grid !== null && grid.worksToday ? (
              <span className="text-sm tabular-nums text-neutral-600">
                {grid.freeSlots} {grid.freeSlots === 1 ? "livre" : "livres"} de {grid.totalSlots}
              </span>
            ) : null}
            {isFull ? (
              <label className="ml-auto flex items-center gap-2 text-sm text-neutral-800">
                <input
                  type="checkbox"
                  checked={encaixe}
                  onChange={(event) => {
                    setEncaixe(event.target.checked);
                    setSelectedStart(null);
                  }}
                  className="h-4 w-4 rounded-md border-neutral-300 accent-primary-600"
                />
                Agendar como encaixe
              </label>
            ) : null}
          </div>

          {loadingSlots ? (
            <LoadingState label="Carregando horários" rows={3} />
          ) : grid !== null && noTimes ? (
            <EmptyState
              title={
                blockedReason !== null
                  ? `Agenda bloqueada: ${blockedReason}`
                  : grid.hasConfiguredSchedule
                    ? "Não atende neste dia"
                    : "Agenda não configurada"
              }
              description={scanMessage ?? `${grid.professionalName} não tem horários neste dia.`}
              action={nextDayButton}
            />
          ) : isFull && !encaixe ? (
            <EmptyState
              title="Agenda lotada neste dia"
              description={
                scanMessage ??
                `Os ${grid.totalSlots} horários de ${grid.professionalName} estão ocupados. Procure o próximo dia livre ou marque "Agendar como encaixe".`
              }
              action={nextDayButton}
            />
          ) : visibleSlots.length > 0 ? (
            <div
              role="group"
              aria-label="Horários livres"
              className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6"
            >
              {visibleSlots.map((slot) => {
                const isSelected = slot.startIso === selectedStart;
                return (
                  <button
                    key={slot.startIso}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedStart(slot.startIso)}
                    className="flex h-11 flex-col items-center justify-center rounded-md border border-neutral-300 bg-white text-sm font-medium tabular-nums text-neutral-900 hover:border-primary-600 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 aria-pressed:border-primary-600 aria-pressed:bg-primary-600 aria-pressed:text-white"
                  >
                    {slot.startLabel}
                    {slot.status === "OCCUPIED" ? (
                      <span className="text-xs font-normal">encaixe</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : error === null ? (
            <p className="text-sm text-neutral-600">
              Escolha um profissional e uma data para ver os horários.
            </p>
          ) : null}
        </section>
      </div>
    </DialogFrame>
  );
}
