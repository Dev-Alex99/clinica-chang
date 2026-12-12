"use client";

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { EncounterPriority } from "@/db/schema/enums";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { apiFetch } from "@/lib/client/api-fetch";
import { appointmentConfirmationMessage, whatsAppHref } from "@/lib/client/patient-messages";
import {
  CancelDialog,
  NoShowDialog,
  patchAppointment,
  RescheduleDialog,
} from "./agenda-panel-dialogs";
import type { AgendaAppointment } from "./agenda-panel-model";
import { useAppointmentCheckIn } from "./use-appointment-check-in";
import {
  formatIsoDateToBr,
  formatTimeBahia,
  getDatePartBahia,
  patientDetailResponseSchema,
  PRIORITY_LABELS,
} from "./types";
import type { ClinicCatalogDto } from "./types";

export type AgendaNotice = { readonly tone: "success" | "error"; readonly text: string };

export interface AgendaActions {
  /** The appointment whose confirmation or check-in is in flight. */
  readonly busyId: string | null;
  readonly priorityOf: (appointmentId: string) => EncounterPriority;
  readonly setPriority: (appointmentId: string, priority: EncounterPriority) => void;
  readonly confirm: (appointment: AgendaAppointment) => void;
  readonly checkIn: (appointment: AgendaAppointment) => void;
  readonly sendWhatsApp: (appointment: AgendaAppointment) => void;
  readonly reschedule: (appointment: AgendaAppointment) => void;
  readonly cancel: (appointment: AgendaAppointment) => void;
  readonly markNoShow: (appointment: AgendaAppointment) => void;
  /** Render once: the dialogs these actions open. */
  readonly overlays: ReactNode;
}

interface UseAgendaActionsOptions {
  readonly catalog: ClinicCatalogDto;
  readonly notify: (notice: AgendaNotice) => void;
  /** Reload the visible view. */
  readonly refresh: () => Promise<void>;
  readonly onCheckedIn?: (() => void) | undefined;
}

type OpenDialog = {
  readonly kind: "reschedule" | "cancel" | "no-show";
  readonly appointment: AgendaAppointment;
} | null;

/** The patient's phone, read when a WhatsApp message is first sent to them. */
async function fetchPatientPhone(patientId: string): Promise<string> {
  const response = await apiFetch(`/api/v1/patients/${patientId}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) return "";
  const parsed = patientDetailResponseSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.data.phone : "";
}

/** What can be done to an appointment from the agenda, and the dialogs that ask first. */
export function useAgendaActions({
  catalog,
  notify,
  refresh,
  onCheckedIn,
}: UseAgendaActionsOptions): AgendaActions {
  const clinicName = useActiveClinicName();
  const [priorities, setPriorities] = useState<Readonly<Record<string, EncounterPriority>>>({});
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const phones = useRef(new Map<string, string>());

  const checkInFlow = useAppointmentCheckIn({
    catalog,
    onSettled: async (appointment, priority, outcome) => {
      if (!outcome.ok) {
        notify({ tone: "error", text: outcome.message });
        if (outcome.status === 409) await refresh();
        return;
      }
      notify({
        tone: "success",
        text: `Check-in realizado! ${appointment.patientDisplayName} foi encaminhado(a) para a Sala de Espera (${PRIORITY_LABELS[priority]}).`,
      });
      await refresh();
      onCheckedIn?.();
    },
  });
  const busyId = confirmingId ?? checkInFlow.busyAppointmentId;
  const priorityOf = (id: string): EncounterPriority => priorities[id] ?? "NORMAL";

  async function confirmAppointment(appointment: AgendaAppointment): Promise<void> {
    setConfirmingId(appointment.id);
    const outcome = await patchAppointment(
      appointment.id,
      { status: "CONFIRMED", version: appointment.version },
      "Não foi possível confirmar o agendamento.",
    );
    setConfirmingId(null);
    if (!outcome.ok) {
      notify({ tone: "error", text: outcome.message });
      if (outcome.status === 409) await refresh();
      return;
    }
    notify({
      tone: "success",
      text: `Presença confirmada para ${appointment.patientDisplayName}.`,
    });
    await refresh();
  }

  async function openWhatsApp(appointment: AgendaAppointment): Promise<void> {
    try {
      const phone =
        phones.current.get(appointment.patientId) ??
        (await fetchPatientPhone(appointment.patientId));
      if (phone.length > 0) phones.current.set(appointment.patientId, phone);
      const message = appointmentConfirmationMessage(
        clinicName,
        appointment.patientDisplayName,
        formatIsoDateToBr(getDatePartBahia(appointment.scheduledStart)),
        formatTimeBahia(appointment.scheduledStart),
        appointment.professionalName,
      );
      window.open(whatsAppHref(phone, message), "_blank", "noopener,noreferrer");
    } catch {
      notify({ tone: "error", text: "Não foi possível abrir o WhatsApp para este paciente." });
    }
  }

  const closeDialog = (): void => setDialog(null);
  const dialogProps =
    dialog === null
      ? null
      : {
          appointment: dialog.appointment,
          onClose: closeDialog,
          onDone: (message: string) => {
            setDialog(null);
            notify({ tone: "success", text: message });
            void refresh();
          },
          onConflict: () => {
            void refresh();
          },
        };

  return {
    busyId,
    priorityOf,
    setPriority: (id, priority) => setPriorities((prev) => ({ ...prev, [id]: priority })),
    confirm: (appointment) => {
      if (busyId === null) void confirmAppointment(appointment);
    },
    checkIn: (appointment) => {
      if (busyId === null) checkInFlow.requestCheckIn(appointment, priorityOf(appointment.id));
    },
    sendWhatsApp: (appointment) => {
      void openWhatsApp(appointment);
    },
    reschedule: (appointment) => setDialog({ kind: "reschedule", appointment }),
    cancel: (appointment) => setDialog({ kind: "cancel", appointment }),
    markNoShow: (appointment) => setDialog({ kind: "no-show", appointment }),
    overlays: (
      <>
        {checkInFlow.roomPicker}
        {dialog?.kind === "reschedule" && dialogProps !== null ? (
          <RescheduleDialog {...dialogProps} catalog={catalog} />
        ) : null}
        {dialog?.kind === "cancel" && dialogProps !== null ? (
          <CancelDialog {...dialogProps} />
        ) : null}
        {dialog?.kind === "no-show" && dialogProps !== null ? (
          <NoShowDialog {...dialogProps} />
        ) : null}
      </>
    ),
  };
}
