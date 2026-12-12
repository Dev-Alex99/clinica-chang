"use client";

import { useState } from "react";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Tabs } from "@/components/ui/tabs";
import { ScheduleBlocksPanel } from "./schedule-config-modal-blocks";
import { useWeeklySchedule, WeeklySchedulePanel } from "./schedule-config-modal-weekly";
import type { ClinicCatalogDto } from "./types";

export interface ScheduleConfigModalProps {
  readonly catalog: ClinicCatalogDto;
  /** The professional to open with; the first of the catalog otherwise. */
  readonly initialProfessionalId?: string | undefined;
  readonly onClose: () => void;
  readonly onSaved: (professionalName: string, customMessage?: string) => void;
}

/**
 * "Configurar horários": each professional's weekly hours, and the clinic's holidays and
 * blocks. Mounted while open; the agenda loads it on first use.
 */
export function ScheduleConfigModal({
  catalog,
  initialProfessionalId,
  onClose,
  onSaved,
}: ScheduleConfigModalProps) {
  const [busy, setBusy] = useState(false);
  const firstProfessional =
    initialProfessionalId !== undefined &&
    catalog.professionals.some((prof) => prof.id === initialProfessionalId)
      ? initialProfessionalId
      : (catalog.professionals[0]?.id ?? "");
  const schedule = useWeeklySchedule(catalog, firstProfessional);

  return (
    <DialogFrame
      title="Configurar horários"
      description="Dias e turnos de cada profissional, feriados e bloqueios da agenda."
      onClose={onClose}
      busy={busy}
      size="lg"
    >
      <Tabs
        label="Configuração da agenda"
        tabs={[
          {
            id: "weekly",
            label: "Horários semanais",
            content: (
              <WeeklySchedulePanel
                catalog={catalog}
                schedule={schedule}
                onClose={onClose}
                onSaved={(name) => onSaved(name)}
                onBusyChange={setBusy}
              />
            ),
          },
          {
            id: "blocks",
            label: "Bloqueios e feriados",
            content: (
              <ScheduleBlocksPanel
                catalog={catalog}
                onClose={onClose}
                onSaved={onSaved}
                onBusyChange={setBusy}
              />
            ),
          },
        ]}
      />
    </DialogFrame>
  );
}
