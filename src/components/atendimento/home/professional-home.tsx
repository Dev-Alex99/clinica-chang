"use client";

import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { PageHeader } from "@/components/ui/page-header";
import type { AuthActor } from "@/lib/auth/roles";
import { formatLongDatePtBr } from "@/lib/format/dates";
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
  const [today] = useState<Date>(() => new Date());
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
    <div className="flex w-full min-w-0 flex-col gap-4">
      <PageHeader title="Início" description={formatLongDatePtBr(today, "sentence-start")} />

      <div
        role="tablist"
        aria-label="Seções do início"
        className="flex gap-1 self-start border-b border-neutral-200 xl:hidden"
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
            className="relative inline-flex h-10 items-center px-3 text-sm font-medium whitespace-nowrap text-neutral-600 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-selected:text-primary-700 aria-selected:after:absolute aria-selected:after:inset-x-2 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary-600 pointer-coarse:h-11"
          >
            {tabLabels[option]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <div
          role="tabpanel"
          aria-labelledby="home-tab-WORK"
          className={`${tab === "WORK" ? "flex" : "hidden"} min-w-0 flex-col gap-4 xl:col-span-8 xl:flex`}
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
          className={`${tab === "INBOX" ? "block" : "hidden"} min-w-0 xl:col-span-4 xl:block`}
        >
          <ProfessionalInbox />
        </div>
      </div>
    </div>
  );
}
