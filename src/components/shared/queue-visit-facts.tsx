import type { AppointmentType } from "@/db/schema/enums";

/** How a queue row names the visit type (spec 03, D4). */
export const QUEUE_VISIT_TYPE_LABELS: Readonly<Record<AppointmentType, string>> = {
  FIRST_VISIT: "1ª vez",
  FOLLOW_UP: "Retorno",
  EXAM: "Exame",
  PROCEDURE: "Procedimento",
  WALK_IN: "Encaixe",
};

interface QueueVisitFactsProps {
  readonly patientAgeLabel: string;
  readonly appointmentType: AppointmentType;
  /** Already cut to 140 characters by the server. */
  readonly receptionNote: string | null;
}

/** The patient's age, the visit type and the reception note, on a doctor's or reception queue row. */
export function QueueVisitFacts({ patientAgeLabel, appointmentType, receptionNote }: QueueVisitFactsProps) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
      <span className="tabular-nums">{patientAgeLabel}</span>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
        {QUEUE_VISIT_TYPE_LABELS[appointmentType]}
      </span>
      {receptionNote !== null && (
        <span className="min-w-0 truncate italic text-slate-600" title={receptionNote}>
          {receptionNote}
        </span>
      )}
    </div>
  );
}
