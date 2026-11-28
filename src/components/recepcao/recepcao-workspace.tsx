"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { AgendaPanel } from "./agenda-panel";
import { PatientPanel } from "./patient-panel";
import { QueueBoard } from "./queue-board";
import { clinicCatalogSchema } from "./types";
import type { ClinicCatalogDto } from "./types";

type RecepcaoTab = "queue" | "agenda" | "patients";

const catalogResponseSchema = z.object({
  data: clinicCatalogSchema,
});

export interface RecepcaoWorkspaceProps {
  readonly initialCatalog: ClinicCatalogDto;
}

const TABS: readonly { readonly id: RecepcaoTab; readonly label: string }[] = [
  { id: "queue", label: "Sala de Espera & Encaminhamento" },
  { id: "agenda", label: "Agenda do Dia" },
  { id: "patients", label: "Pacientes" },
];

export function RecepcaoWorkspace({ initialCatalog }: RecepcaoWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<RecepcaoTab>("queue");
  const [catalog, setCatalog] = useState<ClinicCatalogDto>(initialCatalog);
  const [queueRefreshSignal, setQueueRefreshSignal] = useState(0);

  useEffect(() => {
    if (
      initialCatalog.professionals.length > 0 &&
      initialCatalog.specialties.length > 0
    ) {
      return;
    }

    void (async () => {
      try {
        const response = await fetch("/api/v1/clinic/catalog", {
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
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#263547]">
            Recepção &amp; Atendimento
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Gerencie a sala de espera em tempo real, agendamentos do dia e cadastro e-SUS de pacientes.
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Seções da recepção"
        className="flex flex-wrap gap-2 border-b border-[#C3E7EC] pb-3"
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
              className={`inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 ${
                isActive
                  ? "bg-[#263547] text-white shadow-xs"
                  : "border border-[#C3E7EC] bg-white text-[#263547]/80 hover:bg-[#E6F6F8] hover:text-[#263547]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div>
        {activeTab === "queue" && (
          <QueueBoard catalog={catalog} refreshSignal={queueRefreshSignal} />
        )}
        {activeTab === "agenda" && (
          <AgendaPanel
            catalog={catalog}
            onCheckedIn={handleAppointmentCheckedIn}
          />
        )}
        {activeTab === "patients" && <PatientPanel />}
      </div>
    </div>
  );
}
