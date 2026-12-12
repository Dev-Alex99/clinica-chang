"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { APPOINTMENT_TYPES } from "@/db/schema/enums";
import type { AppointmentType } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { addMinutesToTime, formatAgendaDate } from "./agenda-panel-model";
import type { BookingRequest } from "./agenda-panel-model";
import { PatientPicker } from "./agenda-panel-patient-picker";
import type { PickedPatient } from "./agenda-panel-patient-picker";
import { APPOINTMENT_TYPE_LABELS, BAHIA_UTC_OFFSET, parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

export interface AgendaBookingDialogProps {
  readonly catalog: ClinicCatalogDto;
  readonly request: BookingRequest;
  readonly onClose: () => void;
  /** Booked: the message to show, and the agenda reloads. */
  readonly onBooked: (message: string) => void;
}

interface BookingDraft {
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly roomId: string;
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly appointmentType: AppointmentType;
  readonly isWalkIn: boolean;
  readonly notes: string;
}

function isAppointmentType(value: string): value is AppointmentType {
  return APPOINTMENT_TYPES.some((type) => type === value);
}

function durationOf(catalog: ClinicCatalogDto, specialtyId: string): number {
  return catalog.specialties.find((spec) => spec.id === specialtyId)?.defaultDurationMin ?? 30;
}

function initialDraft(catalog: ClinicCatalogDto, request: BookingRequest): BookingDraft {
  const prof =
    catalog.professionals.find((item) => item.id === request.professionalId) ??
    catalog.professionals[0];
  const requested = request.specialtyId ?? "";
  const specialtyId =
    requested.length > 0 ? requested : (prof?.specialtyIds[0] ?? catalog.specialties[0]?.id ?? "");
  const firstFree = request.freeTimes?.[0];
  const startTime = firstFree?.start ?? "09:00";
  return {
    professionalId: prof?.id ?? "",
    specialtyId,
    roomId: request.roomId ?? prof?.defaultRoomId ?? "",
    date: request.date,
    startTime,
    endTime: firstFree?.end ?? addMinutesToTime(startTime, durationOf(catalog, specialtyId)),
    appointmentType: request.isWalkIn ? "WALK_IN" : "FIRST_VISIT",
    isWalkIn: request.isWalkIn,
    notes: "",
  };
}

/**
 * Book an appointment: from a group of free times in the day grid (the first free time is
 * proposed, the others are one choice away) or as an encaixe at any time.
 */
export function AgendaBookingDialog({
  catalog,
  request,
  onClose,
  onBooked,
}: AgendaBookingDialogProps) {
  const formId = useId();
  const [draft, setDraft] = useState<BookingDraft>(() => initialDraft(catalog, request));
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<BookingDraft>): void => setDraft((prev) => ({ ...prev, ...patch }));
  const freeTimes = request.freeTimes ?? [];
  const fromFreeTimes = freeTimes.length > 0;

  const prof = catalog.professionals.find((item) => item.id === draft.professionalId);
  const specialties =
    prof !== undefined && prof.specialtyIds.length > 0
      ? catalog.specialties.filter((spec) => prof.specialtyIds.includes(spec.id))
      : catalog.specialties;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (patient === null) {
      setError("Selecione ou cadastre o paciente.");
      return;
    }
    if (draft.professionalId.length === 0 || draft.specialtyId.length === 0) {
      setError("Selecione o profissional e a especialidade.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch("/api/v1/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          patientId: patient.id,
          professionalId: draft.professionalId,
          specialtyId: draft.specialtyId,
          roomId: draft.roomId.length > 0 ? draft.roomId : null,
          scheduledStart: `${draft.date}T${draft.startTime}:00${BAHIA_UTC_OFFSET}`,
          scheduledEnd: `${draft.date}T${draft.endTime}:00${BAHIA_UTC_OFFSET}`,
          appointmentType: draft.isWalkIn ? "WALK_IN" : draft.appointmentType,
          isWalkIn: draft.isWalkIn,
          allowOverlap: draft.isWalkIn,
          notes: draft.notes.trim().length > 0 ? draft.notes.trim() : null,
        }),
      });
      if (!response.ok) {
        const rawBody: unknown = await response.json().catch(() => null);
        setError(parseApiError(rawBody, "Não foi possível criar o agendamento.").message);
        return;
      }
      onBooked(`Agendamento confirmado para ${patient.label} às ${draft.startTime}.`);
    } catch {
      setError("Não foi possível falar com o servidor. Verifique a conexão e tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  const title = fromFreeTimes
    ? "Agendar horário"
    : draft.isWalkIn
      ? "Novo encaixe"
      : "Novo agendamento";
  const description = fromFreeTimes
    ? `${prof?.displayName ?? "Profissional"} · ${formatAgendaDate(draft.date)}`
    : "Busque ou cadastre o paciente e confirme o horário.";

  return (
    <DialogFrame
      title={title}
      description={description}
      onClose={onClose}
      busy={busy}
      size="lg"
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy}>
            Confirmar agendamento
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-col gap-4"
      >
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}

        <PatientPicker
          picked={patient}
          onPick={(next) => {
            setPatient(next);
            setError(null);
          }}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          {fromFreeTimes ? (
            <Field label="Horário" hint={`${freeTimes.length} livres neste intervalo`}>
              {(control) => (
                <select
                  {...control}
                  value={draft.startTime}
                  onChange={(event) => {
                    const time = freeTimes.find((item) => item.start === event.target.value);
                    if (time !== undefined) set({ startTime: time.start, endTime: time.end });
                  }}
                >
                  {freeTimes.map((time) => (
                    <option key={time.start} value={time.start}>
                      {`${time.start}–${time.end}`}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : (
            <>
              <Field label="Data">
                {(control) => (
                  <input
                    {...control}
                    type="date"
                    required
                    value={draft.date}
                    onChange={(event) => set({ date: event.target.value })}
                  />
                )}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Início">
                  {(control) => (
                    <input
                      {...control}
                      type="time"
                      required
                      value={draft.startTime}
                      onChange={(event) =>
                        set({
                          startTime: event.target.value,
                          endTime: addMinutesToTime(
                            event.target.value,
                            durationOf(catalog, draft.specialtyId),
                          ),
                        })
                      }
                    />
                  )}
                </Field>
                <Field label="Término">
                  {(control) => (
                    <input
                      {...control}
                      type="time"
                      required
                      value={draft.endTime}
                      onChange={(event) => set({ endTime: event.target.value })}
                    />
                  )}
                </Field>
              </div>
            </>
          )}

          <Field label="Profissional">
            {(control) => (
              <select
                {...control}
                value={draft.professionalId}
                onChange={(event) => {
                  const next = catalog.professionals.find((item) => item.id === event.target.value);
                  const specialtyId = next?.specialtyIds[0] ?? draft.specialtyId;
                  set({
                    professionalId: event.target.value,
                    specialtyId,
                    roomId: next?.defaultRoomId ?? draft.roomId,
                    ...(fromFreeTimes
                      ? {}
                      : {
                          endTime: addMinutesToTime(
                            draft.startTime,
                            durationOf(catalog, specialtyId),
                          ),
                        }),
                  });
                }}
              >
                {catalog.professionals.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.displayName} ({item.councilType} {item.councilNumber})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Especialidade">
            {(control) => (
              <select
                {...control}
                value={draft.specialtyId}
                onChange={(event) =>
                  set({
                    specialtyId: event.target.value,
                    ...(fromFreeTimes
                      ? {}
                      : {
                          endTime: addMinutesToTime(
                            draft.startTime,
                            durationOf(catalog, event.target.value),
                          ),
                        }),
                  })
                }
              >
                {specialties.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.namePt} ({spec.defaultDurationMin} min)
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Consultório / sala">
            {(control) => (
              <select
                {...control}
                value={draft.roomId}
                onChange={(event) => set({ roomId: event.target.value })}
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
          <Field label="Tipo de atendimento">
            {(control) => (
              <select
                {...control}
                value={draft.isWalkIn ? "WALK_IN" : draft.appointmentType}
                onChange={(event) => {
                  const next = event.target.value;
                  if (isAppointmentType(next)) {
                    set({ appointmentType: next, isWalkIn: next === "WALK_IN" });
                  }
                }}
              >
                {APPOINTMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {APPOINTMENT_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        <label className="flex items-start gap-2.5 text-sm text-neutral-800">
          <input
            type="checkbox"
            checked={draft.isWalkIn}
            onChange={(event) =>
              set({
                isWalkIn: event.target.checked,
                appointmentType: event.target.checked
                  ? "WALK_IN"
                  : draft.appointmentType === "WALK_IN"
                    ? "FIRST_VISIT"
                    : draft.appointmentType,
              })
            }
            className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-primary-600"
          />
          <span>
            <span className="font-medium">Encaixe</span>: permite marcar por cima de um horário já
            ocupado.
          </span>
        </label>

        <Field label="Observações administrativas (opcional)">
          {(control) => (
            <textarea
              {...control}
              rows={2}
              value={draft.notes}
              onChange={(event) => set({ notes: event.target.value })}
            />
          )}
        </Field>
      </form>
    </DialogFrame>
  );
}
