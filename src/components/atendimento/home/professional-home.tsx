"use client";

import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { AuthActor } from "@/lib/auth/roles";
import { DoctorQueueClient } from "../doctor-queue-client";
import { ImmunotherapyObservations } from "../immunotherapy/immunotherapy-observations";
import { useInboxTotal } from "./inbox-count-store";
import { ProfessionalAgenda } from "./professional-agenda";
import { ProfessionalInbox } from "./professional-inbox";

type HomeTab = "WORK" | "INBOX";
const HOME_TABS: readonly HomeTab[] = ["WORK", "INBOX"];

export interface ProfessionalHomeProps {
  readonly actor: AuthActor;
}

/**
 * "Início" of the doctor and the psychologist (spec 03, D6): today's queue, the agenda and the
 * inbox. On a wide screen the inbox is a side column; on a tablet it moves into its own tab.
 */
export function ProfessionalHome({ actor }: ProfessionalHomeProps) {
  const [tab, setTab] = useState<HomeTab>("WORK");
  const [agendaRefreshToken, setAgendaRefreshToken] = useState<number>(0);
  const tabRefs = useRef<Partial<Record<HomeTab, HTMLButtonElement | null>>>({});
  const inboxTotal = useInboxTotal();

  const onQueueChanged = useCallback(() => {
    setAgendaRefreshToken((token) => token + 1);
  }, []);

  const tabLabels: Readonly<Record<HomeTab, string>> = {
    WORK: "Fila e agenda",
    INBOX: inboxTotal !== null && inboxTotal > 0 ? `Pendências (${inboxTotal})` : "Pendências",
  };

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const next: HomeTab = tab === "WORK" ? "INBOX" : "WORK";
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <h1 className="sr-only">Início</h1>

      <div
        role="tablist"
        aria-label="Seções do início"
        className="flex gap-1 self-start rounded-xl bg-neutral-100 p-1 xl:hidden"
      >
        {HOME_TABS.map((option) => (
          <button
            key={option}
            ref={(element) => {
              tabRefs.current[option] = element;
            }}
            type="button"
            role="tab"
            id={`home-tab-${option}`}
            aria-selected={tab === option}
            tabIndex={tab === option ? 0 : -1}
            onClick={() => setTab(option)}
            onKeyDown={onTabKeyDown}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-neutral-600 transition aria-selected:bg-white aria-selected:text-neutral-900 aria-selected:shadow-2xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${tab === option ? "bg-primary-600" : "bg-transparent"}`}
            />
            {tabLabels[option]}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-12">
        <div
          role="tabpanel"
          aria-labelledby="home-tab-WORK"
          className={`${tab === "WORK" ? "flex" : "hidden"} flex-col gap-4 xl:col-span-8 xl:flex`}
        >
          {/* Spec 04, D7: the doctor applies immunotherapy and keeps its observation in sight here. */}
          {actor.roles.includes("DOCTOR") && (
            <ImmunotherapyObservations refreshToken={agendaRefreshToken} />
          )}
          <DoctorQueueClient actor={actor} onQueueChanged={onQueueChanged} />
          <ProfessionalAgenda refreshToken={agendaRefreshToken} />
        </div>
        <div
          role="tabpanel"
          aria-labelledby="home-tab-INBOX"
          className={`${tab === "INBOX" ? "block" : "hidden"} xl:col-span-4 xl:block`}
        >
          <ProfessionalInbox />
        </div>
      </div>
    </div>
  );
}
