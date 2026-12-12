"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { z } from "zod";
import { QueueBoard } from "./queue-board";
import { clinicCatalogSchema } from "./types";
import type { ClinicCatalogDto } from "./types";
import { Button } from "@/components/ui/button";
import { TvIcon } from "@/components/ui/icons";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { SubNav } from "@/components/ui/sub-nav";
import { apiFetch } from "@/lib/client/api-fetch";

function ViewLoading() {
  return <LoadingState label="Carregando" rows={4} />;
}

// The waiting room is the reception's home; the agenda and the patients load on their routes.
const AgendaPanel = dynamic(() => import("./agenda-panel").then((module) => module.AgendaPanel), {
  loading: ViewLoading,
});
const PatientPanel = dynamic(
  () => import("./patient-panel").then((module) => module.PatientPanel),
  { loading: ViewLoading },
);

// Pairing the waiting-room TVs is rare: its dialog loads when opened (spec 05, D3).
const TvPairingModal = dynamic(
  () => import("@/components/layout/tv-pairing-modal").then((module) => module.TvPairingModal),
  { ssr: false },
);

/** The reception's sections, each at its own URL (spec 05, ticket 03). */
export type RecepcaoView = "queue" | "agenda" | "patients";

const SECTIONS = [
  { href: "/recepcao", label: "Sala de espera" },
  { href: "/recepcao/agenda", label: "Agenda" },
  { href: "/recepcao/pacientes", label: "Pacientes" },
] as const;

const DESCRIPTIONS: Readonly<Record<RecepcaoView, string>> = {
  queue: "Quem chegou, quem foi chamado e quem está em atendimento.",
  agenda: "Os horários do dia e da semana, check-in e encaixes.",
  patients: "Busca, cadastro e ficha dos pacientes.",
};

const catalogResponseSchema = z.object({
  data: clinicCatalogSchema,
});

export interface RecepcaoWorkspaceProps {
  readonly view: RecepcaoView;
  readonly initialCatalog: ClinicCatalogDto;
  /** A patient to open in Pacientes (`/recepcao/pacientes?paciente=`). */
  readonly openPatientId?: string | null;
  /** Whether this user may record pre-triage from the queue (clinic setting, spec 03 D3). */
  readonly canRecordTriage: boolean;
}

export function RecepcaoWorkspace({
  view,
  initialCatalog,
  openPatientId = null,
  canRecordTriage,
}: RecepcaoWorkspaceProps) {
  const [catalog, setCatalog] = useState<ClinicCatalogDto>(initialCatalog);
  const [isTvPairingOpen, setIsTvPairingOpen] = useState(false);

  useEffect(() => {
    if (initialCatalog.professionals.length > 0 && initialCatalog.specialties.length > 0) {
      return;
    }

    void (async () => {
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          return;
        }
        const rawBody: unknown = await response.json();
        const parsed = catalogResponseSchema.safeParse(rawBody);
        if (parsed.success) {
          setCatalog(parsed.data.data);
        }
      } catch {
        // Keep initialCatalog on transient error
      }
    })();
  }, [initialCatalog]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Recepção"
        description={DESCRIPTIONS[view]}
        actions={
          <Button
            icon={<TvIcon />}
            onClick={() => {
              setIsTvPairingOpen(true);
            }}
          >
            TVs da sala de espera
          </Button>
        }
        subNav={<SubNav label="Seções da recepção" items={SECTIONS} />}
      />

      {view === "queue" && <QueueBoard catalog={catalog} canRecordTriage={canRecordTriage} />}
      {view === "agenda" && <AgendaPanel catalog={catalog} />}
      {view === "patients" && <PatientPanel openPatientId={openPatientId} />}

      {isTvPairingOpen && (
        <TvPairingModal
          isOpen
          onClose={() => {
            setIsTvPairingOpen(false);
          }}
        />
      )}
    </div>
  );
}
