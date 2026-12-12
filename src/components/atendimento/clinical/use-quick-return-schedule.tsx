"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  addDaysToIsoDate,
  formatShortDatePtBr,
  getTodayBahiaDateString,
  QuickScheduleModal,
} from "@/components/shared/quick-schedule-modal";
import type { EncounterWorkspaceData } from "./types";

interface UseQuickReturnScheduleOptions {
  readonly encounter: EncounterWorkspaceData;
  /** Shown after the return was booked. */
  readonly onScheduled: (message: string) => void;
}

/**
 * "Agendar retorno" from the workspace: `open(days, specialtyId)` opens the agenda that many days
 * ahead (`null` days opens it on today) for the encounter's professional; `modal` is rendered once.
 */
export function useQuickReturnSchedule({ encounter, onScheduled }: UseQuickReturnScheduleOptions): {
  readonly open: (daysOffset: number | null, specialtyId: string) => void;
  readonly modal: ReactNode;
} {
  const [isOpen, setIsOpen] = useState(false);
  const [defaultDate, setDefaultDate] = useState<string>(getTodayBahiaDateString);
  const [defaultSpecialtyId, setDefaultSpecialtyId] = useState<string>(encounter.specialty.id);

  function open(daysOffset: number | null, specialtyId: string): void {
    const safeDays =
      daysOffset !== null && Number.isInteger(daysOffset) && daysOffset >= 1 ? daysOffset : 0;
    setDefaultDate(addDaysToIsoDate(getTodayBahiaDateString(), safeDays));
    setDefaultSpecialtyId(specialtyId.trim().length > 0 ? specialtyId : encounter.specialty.id);
    setIsOpen(true);
  }

  const modal = (
    <QuickScheduleModal
      open={isOpen}
      onClose={() => setIsOpen(false)}
      patientId={encounter.patient.id}
      patientName={encounter.patient.socialName ?? encounter.patient.fullName}
      defaultDate={defaultDate}
      defaultProfessionalId={encounter.professionalId}
      defaultSpecialtyId={defaultSpecialtyId}
      title="Agendar retorno"
      onScheduled={(result) => {
        onScheduled(
          `Retorno agendado para ${formatShortDatePtBr(result.date)} às ${result.startLabel} com ${result.professionalName}.`,
        );
      }}
    />
  );
  return { open, modal };
}
