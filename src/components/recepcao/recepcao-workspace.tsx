"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { z } from "zod";
import { QueueBoard } from "./queue-board";
import { clinicCatalogSchema } from "./types";
import type { ClinicCatalogDto } from "./types";
import { Button } from "@/components/ui/button";
import { TvIcon } from "@/components/ui/icons";
import { apiFetch } from "@/lib/client/api-fetch";

function TabLoading() {
  return (
    <p role="status" className="py-8 text-center text-sm text-neutral-600">
      Carregando...
    </p>
  );
}

// The queue is the default tab; the others load on demand.
const AgendaPanel = dynamic(() => import("./agenda-panel").then((module) => module.AgendaPanel), {
  loading: TabLoading,
});
const PatientPanel = dynamic(
  () => import("./patient-panel").then((module) => module.PatientPanel),
  { loading: TabLoading },
);

// Pairing the waiting-room TVs is rare: its dialog loads when opened (spec 05, D3).
const TvPairingModal = dynamic(
  () => import("@/components/layout/tv-pairing-modal").then((module) => module.TvPairingModal),
  { ssr: false },
);

type RecepcaoTab = "queue" | "agenda" | "patients";

const catalogResponseSchema = z.object({
  data: clinicCatalogSchema,
});

export interface RecepcaoWorkspaceProps {
  readonly initialCatalog: ClinicCatalogDto;
  /** A patient to open in the Pacientes tab (`/recepcao?paciente=`). */
  readonly openPatientId?: string | null;
  /** Whether this user may record pre-triage from the queue (clinic setting, spec 03 D3). */
  readonly canRecordTriage: boolean;
}

const TABS: readonly { readonly id: RecepcaoTab; readonly label: string }[] = [
  { id: "queue", label: "Sala de Espera" },
  { id: "agenda", label: "Agenda do Dia" },
  { id: "patients", label: "Pacientes" },
];

export function RecepcaoWorkspace({
  initialCatalog,
  openPatientId = null,
  canRecordTriage,
}: RecepcaoWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<RecepcaoTab>(
    openPatientId === null ? "queue" : "patients",
  );
  const [catalog, setCatalog] = useState<ClinicCatalogDto>(initialCatalog);
  const [queueRefreshSignal, setQueueRefreshSignal] = useState(0);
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

  function handleAppointmentCheckedIn(): void {
    setQueueRefreshSignal((prev) => prev + 1);
  }

  return (
    <div>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight text-neutral-900">Recepção</h1>
          <Button
            size="sm"
            icon={<TvIcon />}
            onClick={() => {
              setIsTvPairingOpen(true);
            }}
          >
            TVs da sala de espera
          </Button>
        </div>

        <div
          role="tablist"
          aria-label="Seções da recepção"
          className="flex flex-wrap items-center gap-1.5"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex h-9 items-center rounded-lg px-3.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-1 ${
                  isActive
                    ? "bg-primary-600 text-white shadow-xs"
                    : "border border-neutral-200 bg-white text-neutral-900/80 hover:bg-primary-50 hover:text-neutral-900"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <div>
        {activeTab === "queue" && (
          <QueueBoard
            catalog={catalog}
            refreshSignal={queueRefreshSignal}
            canRecordTriage={canRecordTriage}
          />
        )}
        {activeTab === "agenda" && (
          <AgendaPanel catalog={catalog} onCheckedIn={handleAppointmentCheckedIn} />
        )}
        {activeTab === "patients" && <PatientPanel openPatientId={openPatientId} />}
      </div>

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
