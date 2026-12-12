"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import type { FieldErrors } from "@/lib/client/validation-details";
import type { AgendaAppointment } from "./agenda-panel-model";
import { BAHIA_UTC_OFFSET, formatTimeBahia, getDatePartBahia, parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

export type PatchOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      readonly status: number | null;
      /** A 422's per-field messages, keyed by the body's paths (the controls' names). */
      readonly fieldErrors: FieldErrors;
    };

/** `PATCH /api/v1/appointments/:id` with the appointment's version (optimistic lock). */
export async function patchAppointment(
  appointmentId: string,
  body: Readonly<Record<string, unknown>>,
  fallbackMessage: string,
): Promise<PatchOutcome> {
  try {
    const response = await apiFetch(`/api/v1/appointments/${appointmentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    if (response.ok) return { ok: true };
    const rawBody: unknown = await response.json().catch(() => null);
    return {
      ok: false,
      message: parseApiError(rawBody, fallbackMessage).message,
      status: response.status,
      fieldErrors: fieldErrorsFromApiError(rawBody),
    };
  } catch {
    return {
      ok: false,
      message: "Não foi possível falar com o servidor. Verifique a conexão e tente de novo.",
      status: null,
      fieldErrors: {},
    };
  }
}

interface AppointmentDialogProps {
  readonly appointment: AgendaAppointment;
  readonly onClose: () => void;
  /** The change was saved: say so and reload the agenda. */
  readonly onDone: (message: string) => void;
  /** Someone changed the appointment meanwhile (409): reload so the screen shows it. */
  readonly onConflict: () => void;
}

/** Runs one PATCH and reports it; the dialog stays open with the error otherwise. */
function useAppointmentPatch({ appointment, onDone, onConflict }: AppointmentDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  async function submit(
    body: Readonly<Record<string, unknown>>,
    fallbackMessage: string,
    successMessage: string,
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFieldErrors({});
    const outcome = await patchAppointment(
      appointment.id,
      { ...body, version: appointment.version },
      fallbackMessage,
    );
    setBusy(false);
    if (outcome.ok) {
      onDone(successMessage);
      return;
    }
    setError(outcome.message);
    setFieldErrors(outcome.fieldErrors);
    if (outcome.status === 409) onConflict();
  }

  return { busy, error, fieldErrors, submit };
}

export function RescheduleDialog(
  props: AppointmentDialogProps & { readonly catalog: ClinicCatalogDto },
) {
  const { appointment, catalog, onClose } = props;
  const formId = useId();
  const { busy, error, fieldErrors, submit } = useAppointmentPatch(props);
  const [date, setDate] = useState(() => getDatePartBahia(appointment.scheduledStart));
  const [startTime, setStartTime] = useState(() => formatTimeBahia(appointment.scheduledStart));
  const [endTime, setEndTime] = useState(() => formatTimeBahia(appointment.scheduledEnd));
  const [professionalId, setProfessionalId] = useState(appointment.professionalId);
  const [roomId, setRoomId] = useState(appointment.roomId ?? "");

  function onSubmit(): Promise<void> {
    return submit(
      {
        professionalId,
        roomId: roomId.length > 0 ? roomId : null,
        scheduledStart: `${date}T${startTime}:00${BAHIA_UTC_OFFSET}`,
        scheduledEnd: `${date}T${endTime}:00${BAHIA_UTC_OFFSET}`,
      },
      "Não foi possível reagendar.",
      `Agendamento de ${appointment.patientDisplayName} reagendado para ${startTime}.`,
    );
  }

  return (
    <DialogFrame
      title="Reagendar"
      description={appointment.patientDisplayName}
      onClose={onClose}
      busy={busy}
      size="sm"
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>
            Voltar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy}>
            Salvar novo horário
          </Button>
        </>
      }
    >
      <Form
        id={formId}
        errors={fieldErrors}
        error={error}
        onSubmit={onSubmit}
        className="flex flex-col gap-4"
      >
        <Field label="Nova data" name="scheduledDate" required>
          {(control) => (
            <input
              {...control}
              data-autofocus
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Início" name="scheduledStart" required>
            {(control) => (
              <input
                {...control}
                type="time"
                value={startTime}
                onChange={(event) => setStartTime(event.target.value)}
              />
            )}
          </Field>
          <Field label="Término" name="scheduledEnd" required>
            {(control) => (
              <input
                {...control}
                type="time"
                value={endTime}
                onChange={(event) => setEndTime(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Profissional" name="professionalId">
          {(control) => (
            <select
              {...control}
              value={professionalId}
              onChange={(event) => {
                const next = event.target.value;
                setProfessionalId(next);
                const room = catalog.professionals.find((prof) => prof.id === next)?.defaultRoomId;
                if (room !== undefined && room !== null) setRoomId(room);
              }}
            >
              {catalog.professionals.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.displayName}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Consultório / sala" name="roomId">
          {(control) => (
            <select {...control} value={roomId} onChange={(event) => setRoomId(event.target.value)}>
              <option value="">Padrão do profissional</option>
              {catalog.rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.namePt}
                </option>
              ))}
            </select>
          )}
        </Field>
      </Form>
    </DialogFrame>
  );
}

export function CancelDialog(props: AppointmentDialogProps) {
  const { appointment, onClose } = props;
  const formId = useId();
  const { busy, error, fieldErrors, submit } = useAppointmentPatch(props);
  const [reason, setReason] = useState("");

  function onSubmit(): Promise<void> {
    const trimmed = reason.trim();
    return submit(
      { status: "CANCELLED", cancellationReason: trimmed.length > 0 ? trimmed : null },
      "Não foi possível cancelar o agendamento.",
      `Agendamento de ${appointment.patientDisplayName} cancelado.`,
    );
  }

  return (
    <DialogFrame
      title="Cancelar agendamento"
      description={`${appointment.patientDisplayName}, ${appointment.startLabel}–${appointment.endLabel}`}
      onClose={onClose}
      busy={busy}
      size="sm"
      actions={
        <>
          <Button onClick={onClose} disabled={busy} data-autofocus>
            Voltar
          </Button>
          <Button type="submit" form={formId} variant="danger" loading={busy}>
            Cancelar agendamento
          </Button>
        </>
      }
    >
      <Form
        id={formId}
        errors={fieldErrors}
        error={error}
        onSubmit={onSubmit}
        className="flex flex-col gap-4"
      >
        <Field label="Motivo do cancelamento (opcional)" name="cancellationReason">
          {(control) => (
            <textarea
              {...control}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
      </Form>
    </DialogFrame>
  );
}

export function NoShowDialog(props: AppointmentDialogProps) {
  const { appointment, onClose } = props;
  const { busy, error, submit } = useAppointmentPatch(props);

  return (
    <DialogFrame
      title="Marcar falta"
      description={`${appointment.patientDisplayName}, ${appointment.startLabel}–${appointment.endLabel}`}
      onClose={onClose}
      busy={busy}
      size="sm"
      actions={
        <>
          <Button onClick={onClose} disabled={busy} data-autofocus>
            Voltar
          </Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={() => {
              void submit(
                { status: "NO_SHOW" },
                "Não foi possível marcar a falta.",
                `Falta registrada para ${appointment.patientDisplayName}.`,
              );
            }}
          >
            Marcar falta
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-neutral-700">
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
        <p>O agendamento passa a constar como falta e o horário deixa de aceitar check-in.</p>
      </div>
    </DialogFrame>
  );
}
