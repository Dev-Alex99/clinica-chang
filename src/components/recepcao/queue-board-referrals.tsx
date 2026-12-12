"use client";

import { z } from "zod";
import {
  INTERNAL_REFERRAL_KINDS,
  INTERNAL_REFERRAL_STATUSES,
  INTERNAL_REFERRAL_URGENCIES,
} from "@/db/schema/enums";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { CalendarIcon } from "@/components/ui/icons";

const internalReferralItemSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  sourceEncounterId: z.string().nullable(),
  fromProfessionalId: z.string(),
  fromProfessionalName: z.string(),
  targetSpecialtyId: z.string().nullable(),
  targetSpecialtyName: z.string().nullable(),
  targetProfessionalId: z.string().nullable(),
  targetProfessionalName: z.string().nullable(),
  kind: z.enum(INTERNAL_REFERRAL_KINDS),
  urgency: z.enum(INTERNAL_REFERRAL_URGENCIES),
  suggestedDays: z.number().nullable(),
  notes: z.string().nullable(),
  status: z.enum(INTERNAL_REFERRAL_STATUSES),
  createdAt: z.string(),
});

export type InternalReferralItemDto = z.infer<typeof internalReferralItemSchema>;

export const internalReferralsResponseSchema = z.object({
  data: z.array(internalReferralItemSchema),
});

export type ReferralResolution = "SCHEDULED" | "DISMISSED";

interface ReferralsStripProps {
  readonly referrals: readonly InternalReferralItemDto[];
  readonly busyReferralId: string | null;
  /** "Encaminhar agora": a same-clinic referral goes to the queue through the walk-in form. */
  readonly onEnqueue: (referral: InternalReferralItemDto) => void;
  readonly onSchedule: (referral: InternalReferralItemDto) => void;
  readonly onResolve: (referral: InternalReferralItemDto, status: ReferralResolution) => void;
}

function kindLabel(referral: InternalReferralItemDto): string {
  if (referral.kind === "INTERNAL_REFERRAL") {
    return referral.urgency === "SAME_DAY" ? "Encaminhamento hoje" : "Encaminhamento";
  }
  if (referral.suggestedDays !== null) {
    return `Retorno em ${referral.suggestedDays} ${referral.suggestedDays === 1 ? "dia" : "dias"}`;
  }
  return "Sugestão de retorno";
}

/** Whether the row's one primary action is "Encaminhar agora" (a same-day referral). */
function enqueuesFirst(referral: InternalReferralItemDto): boolean {
  return referral.kind === "INTERNAL_REFERRAL" && referral.urgency !== "SCHEDULED";
}

/**
 * Requests the consulting rooms sent to reception: referrals to another professional and
 * suggested follow-ups. Each row has one primary action; "Já agendado" and "Dispensar" sit in
 * its menu.
 */
export function ReferralsStrip({
  referrals,
  busyReferralId,
  onEnqueue,
  onSchedule,
  onResolve,
}: ReferralsStripProps) {
  if (referrals.length === 0) {
    return null;
  }
  return (
    <section
      aria-labelledby="queue-referrals-title"
      className="rounded-lg border border-neutral-200 bg-white"
    >
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-4 py-2.5">
        <h2 id="queue-referrals-title" className="text-base font-semibold text-neutral-900">
          Solicitações dos consultórios
        </h2>
        <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary-800">
          {referrals.length}
        </span>
      </div>
      <ul className="divide-y divide-neutral-100">
        {referrals.map((referral) => {
          const busy = busyReferralId === referral.id;
          const isSameDay =
            referral.kind === "INTERNAL_REFERRAL" && referral.urgency === "SAME_DAY";
          const target = [referral.targetSpecialtyName, referral.targetProfessionalName]
            .filter((part) => part !== null)
            .join(" / ");
          const schedule = (
            <Button
              size="sm"
              variant={enqueuesFirst(referral) ? "secondary" : "primary"}
              icon={<CalendarIcon size="sm" />}
              disabled={busy}
              onClick={() => onSchedule(referral)}
            >
              Agendar horário
            </Button>
          );
          return (
            <li
              key={referral.id}
              className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                      isSameDay
                        ? "border-warning-border bg-warning-bg text-warning-text"
                        : "border-info-border bg-info-bg text-info-text"
                    }`}
                  >
                    {kindLabel(referral)}
                  </span>
                  <span className="text-sm font-semibold text-neutral-900">
                    {referral.patientDisplayName}
                  </span>
                </div>
                <p className="mt-1 text-sm text-neutral-600">
                  De{" "}
                  <span className="font-medium text-neutral-800">
                    {referral.fromProfessionalName}
                  </span>
                  {target.length > 0 && (
                    <>
                      {" → "}
                      <span className="font-medium text-primary-700">{target}</span>
                    </>
                  )}
                </p>
                {referral.notes !== null && referral.notes.length > 0 && (
                  <p className="mt-0.5 truncate text-sm text-neutral-600" title={referral.notes}>
                    Obs.: {referral.notes}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                {referral.kind === "INTERNAL_REFERRAL" && (
                  <Button
                    size="sm"
                    variant={enqueuesFirst(referral) ? "primary" : "secondary"}
                    disabled={busy}
                    onClick={() => onEnqueue(referral)}
                  >
                    Encaminhar agora
                  </Button>
                )}
                {schedule}
                <ActionMenu
                  label={`Mais ações para a solicitação de ${referral.patientDisplayName}`}
                  items={[
                    {
                      label: "Já agendado",
                      disabled: busy,
                      onSelect: () => onResolve(referral, "SCHEDULED"),
                    },
                    {
                      label: "Dispensar",
                      disabled: busy,
                      onSelect: () => onResolve(referral, "DISMISSED"),
                    },
                  ]}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
