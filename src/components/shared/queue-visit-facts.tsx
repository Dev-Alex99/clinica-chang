import { Fragment } from "react";
import type { AppointmentType } from "@/db/schema/enums";
import { VITAL_FLAG_LABELS } from "@/lib/clinical/vital-flags";
import type { QueueTriageDto } from "./triage/triage-api";

/** How a queue row names the visit type (spec 03, D4). */
export const QUEUE_VISIT_TYPE_LABELS: Readonly<Record<AppointmentType, string>> = {
  FIRST_VISIT: "1ª vez",
  FOLLOW_UP: "Retorno",
  EXAM: "Exame",
  PROCEDURE: "Procedimento",
  WALK_IN: "Encaixe",
};

interface QueueVisitFactsProps {
  /** Facts read before the age, on the same line ("Chegada 09:15"). */
  readonly lead?: readonly string[];
  readonly patientAgeLabel: string;
  readonly appointmentType: AppointmentType;
  /** Already cut to 140 characters by the server. */
  readonly receptionNote: string | null;
  /** Reception pre-triage; `null` for Psychology. */
  readonly triage?: QueueTriageDto;
}

/** Short facts joined by a quiet middle dot, each its own text so it wraps whole. */
export function DotSeparated({ items }: { readonly items: readonly string[] }) {
  return items.map((item, index) => (
    <Fragment key={`${index}-${item}`}>
      {index > 0 && (
        <span className="text-neutral-400" aria-hidden="true">
          ·
        </span>
      )}
      <span>{item}</span>
    </Fragment>
  ));
}

/**
 * "Triagem ✓", the first line of the chief complaint and the altered values (spec 03, D3), as
 * text: the altered values read in the danger tone, but a queue card keeps its pills for the
 * status and the legal priority (09/03).
 */
function QueueTriageFacts({ triage }: { readonly triage: NonNullable<QueueTriageDto> }) {
  if (!triage.recorded) {
    return null;
  }
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs text-neutral-700">
      <span className="font-semibold text-success-800">Triagem ✓</span>
      {triage.chiefComplaintPreview !== null && (
        <span className="min-w-0 truncate" title={triage.chiefComplaintPreview}>
          {triage.chiefComplaintPreview}
        </span>
      )}
      {triage.flags.length > 0 && (
        <span
          role="group"
          aria-label="Sinais vitais alterados"
          className="inline-flex flex-wrap items-baseline gap-x-1.5 font-semibold text-danger-800"
        >
          <DotSeparated items={triage.flags.map((flag) => VITAL_FLAG_LABELS[flag])} />
        </span>
      )}
    </p>
  );
}

/**
 * The arrival, the patient's age, the visit type, the reception note and the triage on a queue
 * card or row: secondary text under the name, never pills (09/03).
 */
export function QueueVisitFacts({
  lead = [],
  patientAgeLabel,
  appointmentType,
  receptionNote,
  triage = null,
}: QueueVisitFactsProps) {
  return (
    <div className="space-y-0.5">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs tabular-nums text-neutral-600">
        <DotSeparated
          items={[...lead, patientAgeLabel, QUEUE_VISIT_TYPE_LABELS[appointmentType]]}
        />
      </p>
      {receptionNote !== null && (
        <p
          className="line-clamp-2 min-w-0 text-xs break-words text-neutral-700 italic"
          title={receptionNote}
        >
          {receptionNote}
        </p>
      )}
      {triage !== null && <QueueTriageFacts triage={triage} />}
    </div>
  );
}
