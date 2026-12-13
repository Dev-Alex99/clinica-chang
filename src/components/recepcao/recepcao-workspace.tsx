"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { TvIcon } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";

// Pairing the waiting-room TVs is rare: its dialog loads when opened (spec 05, D3).
const TvPairingModal = dynamic(
  () => import("@/components/layout/tv-pairing-modal").then((module) => module.TvPairingModal),
  { ssr: false },
);

/**
 * The reception's sections, each at its own URL (spec 05, ticket 03). The app bar is their one
 * navigation (09/03): the page names the section as the bar does and adds no second menu.
 */
export type RecepcaoView = "queue" | "agenda" | "patients";

const TITLES: Readonly<Record<RecepcaoView, string>> = {
  queue: "Recepção",
  agenda: "Agenda",
  patients: "Pacientes",
};

const DESCRIPTIONS: Readonly<Record<RecepcaoView, string>> = {
  queue: "Quem chegou, quem foi chamado e quem está em atendimento.",
  agenda: "Os horários do dia e da semana, check-in e encaixes.",
  patients: "Busca, cadastro e ficha dos pacientes.",
};

export interface RecepcaoWorkspaceProps {
  readonly view: RecepcaoView;
  /**
   * The section's view, chosen by its route. Each route imports only its own view, so the
   * agenda and the patients are not in the waiting room's bundle, and they render on the server
   * in the same tree as on the client (a `next/dynamic` boundary here shifted their `useId`s).
   */
  readonly children: ReactNode;
}

/** The reception's header (the section's title, the TVs) around the section's view. */
export function RecepcaoWorkspace({ view, children }: RecepcaoWorkspaceProps) {
  const [isTvPairingOpen, setIsTvPairingOpen] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={TITLES[view]}
        description={DESCRIPTIONS[view]}
        actions={
          <Button
            icon={<TvIcon />}
            data-tour="tv-pairing"
            onClick={() => {
              setIsTvPairingOpen(true);
            }}
          >
            TVs da sala de espera
          </Button>
        }
      />

      {children}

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
