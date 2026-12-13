"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { SCHEDULE_BLOCK_TYPES } from "@/db/schema/enums";
import type { ScheduleBlockType } from "@/db/schema/enums";
import { DateField, TimeField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import { formatIsoDateToBr, getTodayBahiaIso, parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

const BLOCK_TYPE_LABELS: Readonly<Record<ScheduleBlockType, string>> = {
  HOLIDAY: "Feriado",
  VACATION: "Férias",
  UNAVAILABLE: "Indisponível",
  MAINTENANCE: "Manutenção",
};

const calendarBlockSchema = z.object({
  id: z.string(),
  professionalId: z.string().nullable(),
  professionalName: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES),
  reason: z.string(),
});

type CalendarBlock = z.infer<typeof calendarBlockSchema>;

const listResponseSchema = z.object({ data: z.array(calendarBlockSchema) });

function isBlockType(value: string): value is ScheduleBlockType {
  return SCHEDULE_BLOCK_TYPES.some((type) => type === value);
}

function dateRange(start: string, end: string): string {
  return start === end
    ? formatIsoDateToBr(start)
    : `${formatIsoDateToBr(start)} a ${formatIsoDateToBr(end)}`;
}

function timeWindow(start: string | null, end: string | null): string {
  return start === null || end === null ? "dia inteiro" : `${start.slice(0, 5)}–${end.slice(0, 5)}`;
}

const NO_ERRORS: FormErrors = {};

const SERVER_DOWN = "Não foi possível falar com o servidor. Verifique a conexão e tente de novo.";

interface BlocksPanelProps {
  readonly catalog: ClinicCatalogDto;
  readonly onClose: () => void;
  readonly onSaved: (scopeName: string, message: string) => void;
  readonly onBusyChange: (busy: boolean) => void;
}

/** Holidays, vacations and one-off unavailability, for the whole clinic or one professional. */
export function ScheduleBlocksPanel({ catalog, onClose, onSaved, onBusyChange }: BlocksPanelProps) {
  const today = getTodayBahiaIso();
  const [blocks, setBlocks] = useState<readonly CalendarBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // The new block's form: the server's answer, its 422 details, and a key that starts it over.
  const [createError, setCreateError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<FormErrors>(NO_ERRORS);
  const [formKey, setFormKey] = useState(0);
  const [scope, setScope] = useState("");
  const [blockType, setBlockType] = useState<ScheduleBlockType>("HOLIDAY");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("12:00");
  const [reason, setReason] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ fromDate: getTodayBahiaIso() });
      const response = await apiFetch(`/api/v1/schedule-blocks?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(parseApiError(rawBody, "Não foi possível carregar os bloqueios.").message);
        return;
      }
      const parsed = listResponseSchema.safeParse(rawBody);
      if (parsed.success) setBlocks(parsed.data.data);
      else setError("Não foi possível ler os bloqueios.");
    } catch {
      setError(SERVER_DOWN);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // What the fields' own constraints (`required`, `min`) cannot say; keyed by the API's paths,
  // so the Form marks and focuses the field. The dates and a reversed time are the fields' own.
  const clientErrors = useMemo((): FormErrors => {
    const found: Record<string, string> = {};
    if (reason.trim().length === 0) {
      found.reason = "Informe o motivo (por exemplo: feriado, férias).";
    }
    if (!allDay && startTime.length > 0 && endTime === startTime) {
      found.endTime = "O horário de término deve ser posterior ao horário de início.";
    }
    return found;
  }, [reason, allDay, startTime, endTime]);
  const formErrors = useMemo(
    (): FormErrors => ({ ...serverErrors, ...clientErrors }),
    [serverErrors, clientErrors],
  );

  async function create(): Promise<void> {
    if (creating || removingId !== null) return;
    setSuccess(null);
    setError(null);
    setCreateError(null);
    setServerErrors(NO_ERRORS);
    if (Object.keys(clientErrors).length > 0) return;
    setCreating(true);
    onBusyChange(true);
    try {
      const response = await apiFetch("/api/v1/schedule-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          professionalId: scope.length > 0 ? scope : null,
          startDate,
          endDate,
          startTime: allDay ? null : startTime,
          endTime: allDay ? null : endTime,
          blockType,
          reason: reason.trim(),
        }),
      });
      if (!response.ok) {
        const rawBody: unknown = await response.json().catch(() => null);
        setCreateError(
          parseApiError(
            rawBody,
            response.status === 403
              ? "Apenas recepção e administração podem cadastrar bloqueios."
              : "Não foi possível adicionar o bloqueio.",
          ).message,
        );
        setServerErrors(fieldErrorsFromApiError(rawBody));
        return;
      }
      const scopeName =
        scope.length > 0
          ? (catalog.professionals.find((prof) => prof.id === scope)?.displayName ?? "Profissional")
          : "toda a clínica";
      setReason("");
      // A fresh form for the next block: the empty reason is not an error until it is submitted.
      setFormKey((key) => key + 1);
      setSuccess(`Bloqueio registrado para ${scopeName} (${dateRange(startDate, endDate)}).`);
      onSaved(scopeName, `Bloqueio de agenda adicionado (${scopeName}).`);
      await load();
    } catch {
      setCreateError(SERVER_DOWN);
    } finally {
      setCreating(false);
      onBusyChange(false);
    }
  }

  async function remove(block: CalendarBlock): Promise<void> {
    if (removingId !== null || creating) return;
    setError(null);
    setSuccess(null);
    setRemovingId(block.id);
    onBusyChange(true);
    try {
      const response = await apiFetch(`/api/v1/schedule-blocks/${block.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        const rawBody: unknown = await response.json().catch(() => null);
        setError(
          parseApiError(
            rawBody,
            response.status === 403
              ? "Apenas recepção e administração podem remover bloqueios."
              : "Não foi possível remover o bloqueio.",
          ).message,
        );
        return;
      }
      setBlocks((prev) => prev.filter((item) => item.id !== block.id));
      setConfirmingId(null);
      setSuccess(`Bloqueio "${block.reason}" removido.`);
      onSaved(block.professionalName, `Bloqueio "${block.reason}" removido.`);
    } catch {
      setError(SERVER_DOWN);
    } finally {
      setRemovingId(null);
      onBusyChange(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 pt-4">
      {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
      {success === null ? null : <InlineAlert tone="success">{success}</InlineAlert>}

      <Form
        key={formKey}
        aria-label="Novo bloqueio"
        errors={formErrors}
        error={createError}
        onSubmit={create}
        className="flex flex-col gap-3 rounded-lg border border-neutral-200 p-3"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Aplicar a">
            {(control) => (
              <select
                {...control}
                data-autofocus
                value={scope}
                disabled={creating}
                onChange={(event) => setScope(event.target.value)}
              >
                <option value="">Toda a clínica</option>
                {catalog.professionals.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.displayName} ({prof.councilType} {prof.councilNumber})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Tipo">
            {(control) => (
              <select
                {...control}
                value={blockType}
                disabled={creating}
                onChange={(event) => {
                  if (isBlockType(event.target.value)) setBlockType(event.target.value);
                }}
              >
                {SCHEDULE_BLOCK_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {BLOCK_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Data de início" name="startDate" required>
            {(control) => (
              <DateField
                {...control}
                value={startDate}
                disabled={creating}
                onValueChange={(nextValue) => {
                  setStartDate(nextValue);
                  if (nextValue.length === 10 && endDate < nextValue) {
                    setEndDate(nextValue);
                  }
                }}
              />
            )}
          </Field>
          <Field label="Data de fim" name="endDate" required>
            {(control) => (
              <DateField
                {...control}
                min={startDate}
                value={endDate}
                disabled={creating}
                onValueChange={setEndDate}
              />
            )}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-neutral-800">
          <input
            type="checkbox"
            checked={allDay}
            disabled={creating}
            onChange={(event) => setAllDay(event.target.checked)}
            className="h-4 w-4 rounded-md border-neutral-300 accent-primary-600"
          />
          Dia inteiro
        </label>
        {allDay ? null : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Hora de início" name="startTime" required>
              {(control) => (
                <TimeField
                  {...control}
                  value={startTime}
                  disabled={creating}
                  onValueChange={setStartTime}
                />
              )}
            </Field>
            <Field label="Hora de fim" name="endTime" required>
              {(control) => (
                <TimeField
                  {...control}
                  // The server refuses an end at or before the start, on any day of the block.
                  min={startTime.length > 0 ? startTime : undefined}
                  value={endTime}
                  disabled={creating}
                  onValueChange={setEndTime}
                />
              )}
            </Field>
          </div>
        )}
        <Field
          label="Motivo"
          name="reason"
          required
          hint="Aparece na grade: feriado nacional, férias, congresso…"
        >
          {(control) => (
            <input
              {...control}
              maxLength={200}
              value={reason}
              disabled={creating}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={creating}>
            Adicionar bloqueio
          </Button>
        </div>
      </Form>

      <section aria-labelledby="schedule-blocks-heading" className="flex flex-col gap-2">
        <h3 id="schedule-blocks-heading" className="text-sm font-semibold text-neutral-900">
          Bloqueios ativos e futuros ({blocks.length})
        </h3>
        {loading ? (
          <LoadingState label="Carregando bloqueios" rows={3} />
        ) : blocks.length === 0 ? (
          <EmptyState
            title="Nenhum bloqueio ativo ou futuro"
            description="Feriados, férias e indisponibilidades aparecem aqui."
          />
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
            {blocks.map((block) => (
              <li
                key={block.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-medium text-neutral-900">
                    {BLOCK_TYPE_LABELS[block.blockType]}: {block.reason}
                  </p>
                  <p className="text-xs tabular-nums text-neutral-600">
                    {block.professionalName} · {dateRange(block.startDate, block.endDate)} ·{" "}
                    {timeWindow(block.startTime, block.endTime)}
                  </p>
                </div>
                {confirmingId === block.id ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-neutral-700">Remover este bloqueio?</span>
                    <Button
                      size="sm"
                      onClick={() => setConfirmingId(null)}
                      disabled={removingId !== null}
                    >
                      Manter
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={removingId === block.id}
                      onClick={() => {
                        void remove(block);
                      }}
                    >
                      Remover
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remover o bloqueio ${block.reason}`}
                    disabled={removingId !== null || creating}
                    onClick={() => setConfirmingId(block.id)}
                  >
                    Remover
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-3">
        <p className="text-sm text-neutral-600">Os bloqueios valem na hora para a agenda.</p>
        <Button onClick={onClose} disabled={creating || removingId !== null}>
          Fechar
        </Button>
      </div>
    </div>
  );
}
