"use client";

import { useCallback, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import type { AuthActor } from "@/lib/auth/roles";
import { formatLongDatePtBr } from "@/lib/format/dates";
import { DoctorQueueClient } from "../doctor-queue-client";
import { ImmunotherapyObservations } from "../immunotherapy/immunotherapy-observations";
import { useInboxTotal } from "./inbox-count-store";
import { ProfessionalAgenda } from "./professional-agenda";
import { ProfessionalInbox } from "./professional-inbox";

export interface ProfessionalHomeProps {
  readonly actor: AuthActor;
}

/**
 * "Início" of the doctor and the psychologist (spec 03, D6): today's queue, the agenda and the
 * inbox. On a wide screen the inbox is a side column; on a tablet it moves into its own tab.
 */
export function ProfessionalHome({ actor }: ProfessionalHomeProps) {
  const [agendaRefreshToken, setAgendaRefreshToken] = useState<number>(0);
  const [today] = useState<Date>(() => new Date());
  const inboxTotal = useInboxTotal();

  const onQueueChanged = useCallback(() => {
    setAgendaRefreshToken((token) => token + 1);
  }, []);

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <PageHeader title="Início" description={formatLongDatePtBr(today, "sentence-start")} />

      <Tabs
        label="Seções do início"
        splitFrom="xl"
        panelsClassName="grid grid-cols-1 items-start gap-4 xl:grid-cols-12"
        tabs={[
          {
            id: "fila",
            label: "Fila e agenda",
            panelClassName: "xl:col-span-8",
            content: (
              <div className="flex flex-col gap-4">
                {/* Spec 04, D7: the doctor applies immunotherapy and keeps its observation in sight here. */}
                {actor.roles.includes("DOCTOR") && (
                  <ImmunotherapyObservations refreshToken={agendaRefreshToken} />
                )}
                <DoctorQueueClient actor={actor} onQueueChanged={onQueueChanged} />
                <ProfessionalAgenda refreshToken={agendaRefreshToken} />
              </div>
            ),
          },
          {
            id: "pendencias",
            label: "Pendências",
            count: inboxTotal !== null && inboxTotal > 0 ? inboxTotal : null,
            panelClassName: "xl:col-span-4",
            content: <ProfessionalInbox />,
          },
        ]}
      />
    </div>
  );
}
