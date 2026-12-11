"use client";

import type { FormPatientContext, FormValues } from "@/lib/clinical/forms/form-definition";
import { overdueScreenings } from "@/lib/clinical/forms/gynecology-screening";

interface GynecologyScreeningNoticeProps {
  readonly values: FormValues;
  readonly patient: FormPatientContext;
  /** The consultation date (`AAAA-MM-DD`, America/Bahia). */
  readonly referenceDate: string;
}

/**
 * The preventivo / mammography reminder of the Ginecologia/Obstetrícia form (spec 04, D6). A polite
 * status region that stays mounted, so a reminder appearing or clearing as the doctor types the
 * last-exam dates is announced at the next pause. Shown, never stored.
 */
export function GynecologyScreeningNotice({
  values,
  patient,
  referenceDate,
}: GynecologyScreeningNoticeProps) {
  const reminders = overdueScreenings(values, patient, referenceDate);
  return (
    <div role="status" aria-label="Rastreamento">
      {reminders.length > 0 && (
        <div className="rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-sm text-warning-900">
          <p className="font-semibold">Rastreamento pendente</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {reminders.map((reminder) => (
              <li key={reminder.screening}>{reminder.messagePt}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-warning-900/80">
            Intervalos por idade pendentes de validação clínica.
          </p>
        </div>
      )}
    </div>
  );
}
