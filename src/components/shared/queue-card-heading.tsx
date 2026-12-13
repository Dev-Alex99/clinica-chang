import type { ReactNode } from "react";
import type { EncounterPriority } from "@/db/schema/enums";
import { PriorityBadge } from "@/components/ui/clinical-badges";
import { DotSeparated } from "./queue-visit-facts";
import { QueueWaitTime } from "./queue-wait-time";

export interface QueueCardHeadingProps {
  readonly queueNumber: string;
  readonly patientName: string;
  /** A reception card is a section of the board (`h3`); a doctor's row is a list item. */
  readonly nameAs: "h3" | "span";
  readonly waitMinutes: number;
  /** The one pill besides the priority: the encounter status, or "Novo" on a doctor's row. */
  readonly badge?: ReactNode;
  /** Only a legal priority or an urgency shows; a normal one is the default and says nothing. */
  readonly priority: EncounterPriority;
  /** Where the patient goes ("Dr. Carlos Chang", "Consultório 1"), as text after the pills. */
  readonly destination: readonly string[];
}

/**
 * The top of a queue card or row (09/03), shared by the reception board and the doctor's
 * "Próximos na fila": the call number and the name, the wait at the right, then at most two
 * pills (status and legal priority) and where the patient goes as text.
 */
export function QueueCardHeading({
  queueNumber,
  patientName,
  nameAs: Name,
  waitMinutes,
  badge,
  priority,
  destination,
}: QueueCardHeadingProps) {
  const showsPriority = priority !== "NORMAL";
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-primary-700">
            {queueNumber}
          </span>
          <Name className="min-w-0 text-sm font-semibold break-words text-neutral-900">
            {patientName}
          </Name>
        </div>
        <QueueWaitTime minutes={waitMinutes} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-700">
        {badge}
        {showsPriority && <PriorityBadge priority={priority} />}
        <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <DotSeparated items={destination} />
        </span>
      </div>
    </div>
  );
}
