"use client";

import type { EncounterImmunotherapy } from "@/lib/immunotherapy/immunotherapy-schemas";
import { followUpDaysUntil } from "@/lib/immunotherapy/immunotherapy-schedule";
import {
  fetchEncounterImmunotherapy,
  formatClinicDate,
  formatClinicTime,
} from "./immunotherapy-api";

/** The encounter's immunotherapy for the close, or `null` when it did not load (it never blocks). */
export async function loadCloseImmunotherapy(
  encounterId: string,
): Promise<EncounterImmunotherapy | null> {
  const result = await fetchEncounterImmunotherapy(encounterId);
  return result.ok ? result.data : null;
}

/** Days until the next application, the return the close proposes when the prontuário names none. */
export function immunotherapyFollowUpDays(
  immunotherapy: EncounterImmunotherapy | null,
  now: Date,
): number | null {
  if (immunotherapy === null || immunotherapy.nextDoseDate === null) {
    return null;
  }
  return followUpDaysUntil(immunotherapy.nextDoseDate, now);
}

export interface ImmunotherapyCloseNoticeProps {
  readonly immunotherapy: EncounterImmunotherapy | null;
}

/**
 * The one-click close (spec 03, D10) with immunotherapy (spec 04, D7): warns while a dose of this
 * encounter is still under observation or awaits its reaction, and never blocks the close. The
 * patient stays "Em observação" on the doctor's home until the reaction is recorded.
 */
export function ImmunotherapyCloseNotice({ immunotherapy }: ImmunotherapyCloseNoticeProps) {
  if (
    immunotherapy === null ||
    (immunotherapy.pendingReactions.length === 0 && immunotherapy.nextDoseDate === null)
  ) {
    return null;
  }
  const now = Date.now();
  const running = immunotherapy.pendingReactions.filter(
    (dose) => Date.parse(dose.observationEndsAt) > now,
  );
  const lastEnd = running
    .map((dose) => dose.observationEndsAt)
    .sort()
    .at(-1);
  return (
    <div className="space-y-1.5">
      {immunotherapy.pendingReactions.length > 0 && (
        <div
          role="note"
          aria-labelledby="immunotherapy-close-notice-title"
          className="rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-xs text-warning-900"
        >
          <p id="immunotherapy-close-notice-title" className="font-semibold">
            Imunoterapia em observação
          </p>
          <p className="mt-1">
            {lastEnd === undefined
              ? "A reação à aplicação ainda não foi registrada."
              : `Paciente em observação até ${formatClinicTime(lastEnd)}.`}{" "}
            O atendimento pode ser finalizado; registre a reação depois pelo início.
          </p>
        </div>
      )}
      {immunotherapy.nextDoseDate !== null && (
        <p className="text-xs text-neutral-900">
          Próxima aplicação de imunoterapia: {formatClinicDate(immunotherapy.nextDoseDate)}
        </p>
      )}
    </div>
  );
}
