import type { AppointmentType } from "@/db/schema/enums";
import type { QueueTriageDto } from "./triage/triage-api";
import { VitalFlagChips } from "./triage/vital-flag-chips";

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
  /** Reception pre-triage; `null` for Psychology. */
  readonly triage?: QueueTriageDto;
}

/** "Triagem ✓", the first line of the chief complaint and the altered values (spec 03, D3). */
function QueueTriageFacts({ triage }: { readonly triage: NonNullable<QueueTriageDto> }) {
  if (!triage.recorded) {
    return null;
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      <span className="rounded-full bg-success-50 px-2 py-0.5 text-xs font-semibold text-success-800 ring-1 ring-inset ring-success-200">
        Triagem ✓
      </span>
      {triage.chiefComplaintPreview !== null && (
        <span className="min-w-0 truncate text-neutral-700" title={triage.chiefComplaintPreview}>
          {triage.chiefComplaintPreview}
        </span>
      )}
      <VitalFlagChips flags={triage.flags} />
    </div>
  );
}

/** The patient's age, the visit type, the reception note and the triage, on a doctor's or reception queue row. */
export function QueueVisitFacts({
  patientAgeLabel,
  appointmentType,
  receptionNote,
  triage = null,
}: QueueVisitFactsProps) {
  return (
    <div className="space-y-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-600">
        <span className="tabular-nums">{patientAgeLabel}</span>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700 ring-1 ring-inset ring-neutral-200">
          {QUEUE_VISIT_TYPE_LABELS[appointmentType]}
        </span>
        {receptionNote !== null && (
          <span
            className="line-clamp-2 min-w-0 break-words italic text-neutral-600"
            title={receptionNote}
          >
            {receptionNote}
          </span>
        )}
      </div>
      {triage !== null && <QueueTriageFacts triage={triage} />}
    </div>
  );
}
