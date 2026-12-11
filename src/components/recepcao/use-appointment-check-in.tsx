"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { EncounterPriority } from "@/db/schema/enums";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { parseApiError } from "./types";
import type { ClinicCatalogDto } from "./types";

export interface CheckInAppointment {
  readonly id: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly roomId: string | null;
}

export type CheckInOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly status: number | null };

type CheckInCatalog = Pick<ClinicCatalogDto, "rooms" | "professionals">;

export interface UseAppointmentCheckInOptions {
  readonly catalog: CheckInCatalog;
  /** Called once per request that reached (or failed to reach) the server. */
  readonly onSettled: (
    appointment: CheckInAppointment,
    priority: EncounterPriority,
    outcome: CheckInOutcome,
  ) => Promise<void> | void;
}

export interface AppointmentCheckIn {
  readonly busyAppointmentId: string | null;
  readonly requestCheckIn: (appointment: CheckInAppointment, priority: EncounterPriority) => void;
  /** Render once: the mandatory room selector, shown when no room can be resolved. */
  readonly roomPicker: ReactNode;
}

interface PendingCheckIn {
  readonly appointment: CheckInAppointment;
  readonly priority: EncounterPriority;
}

/** The appointment's room, else the professional's default room. Never an arbitrary room. */
export function resolveCheckInRoomId(
  appointment: CheckInAppointment,
  professionals: CheckInCatalog["professionals"],
): string | null {
  return (
    appointment.roomId ??
    professionals.find((prof) => prof.id === appointment.professionalId)?.defaultRoomId ??
    null
  );
}

async function postCheckIn(
  appointment: CheckInAppointment,
  priority: EncounterPriority,
  roomId: string,
): Promise<CheckInOutcome> {
  try {
    const response = await apiFetch("/api/v1/encounters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ appointmentId: appointment.id, priorityLevel: priority, roomId }),
    });
    if (response.ok) {
      return { ok: true };
    }
    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }
    const parsed = parseApiError(rawBody, "Não foi possível realizar o check-in.");
    return { ok: false, message: parsed.message, status: response.status };
  } catch {
    return { ok: false, message: "Erro de conexão ao realizar check-in.", status: null };
  }
}

/**
 * Checks an appointment in with an explicit room: the appointment's, the professional's
 * default, or one reception picks in a mandatory selector. It never guesses a room.
 */
export function useAppointmentCheckIn({
  catalog,
  onSettled,
}: UseAppointmentCheckInOptions): AppointmentCheckIn {
  const [busyAppointmentId, setBusyAppointmentId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCheckIn | null>(null);

  async function submit(
    appointment: CheckInAppointment,
    priority: EncounterPriority,
    roomId: string,
  ): Promise<void> {
    setBusyAppointmentId(appointment.id);
    try {
      const outcome = await postCheckIn(appointment, priority, roomId);
      await onSettled(appointment, priority, outcome);
    } finally {
      setBusyAppointmentId(null);
    }
  }

  function requestCheckIn(appointment: CheckInAppointment, priority: EncounterPriority): void {
    if (busyAppointmentId !== null) {
      return;
    }
    const roomId = resolveCheckInRoomId(appointment, catalog.professionals);
    if (roomId === null) {
      setPending({ appointment, priority });
      return;
    }
    void submit(appointment, priority, roomId);
  }

  const roomPicker =
    pending === null ? null : (
      <CheckInRoomDialog
        patientDisplayName={pending.appointment.patientDisplayName}
        rooms={catalog.rooms}
        onCancel={() => setPending(null)}
        onConfirm={(roomId) => {
          setPending(null);
          void submit(pending.appointment, pending.priority, roomId);
        }}
      />
    );

  return { busyAppointmentId, requestCheckIn, roomPicker };
}

function CheckInRoomDialog({
  patientDisplayName,
  rooms,
  onCancel,
  onConfirm,
}: {
  readonly patientDisplayName: string;
  readonly rooms: CheckInCatalog["rooms"];
  readonly onCancel: () => void;
  readonly onConfirm: (roomId: string) => void;
}) {
  const titleId = useId();
  const selectId = useId();
  const [roomId, setRoomId] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (roomId.length > 0) {
      onConfirm(roomId);
    }
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onCancel}
      className="max-w-md rounded-2xl border-neutral-200 p-6"
    >
      <form onSubmit={handleSubmit}>
        <h2 id={titleId} className="text-lg font-bold text-neutral-900">
          Selecione o consultório
        </h2>
        <p className="mt-2 text-sm text-neutral-900/85">
          O agendamento de {patientDisplayName} não tem consultório e o profissional não tem um
          consultório padrão. Escolha onde será o atendimento.
        </p>
        <label
          htmlFor={selectId}
          className="mt-4 mb-1 block text-sm font-semibold text-neutral-800"
        >
          Consultório
        </label>
        <select
          id={selectId}
          required
          data-autofocus
          value={roomId}
          onChange={(event) => setRoomId(event.target.value)}
          className="block h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20 user-invalid:border-danger-600"
        >
          <option value="" disabled>
            Selecione o consultório
          </option>
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.namePt}
            </option>
          ))}
        </select>
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-10 rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="min-h-10 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
          >
            Fazer check-in
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
