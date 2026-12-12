import { Button } from "@/components/ui/button";
import { StatusBadge, statusLabel } from "@/components/ui/status-badge";
import type { EncounterStatus } from "../doctor-queue-schemas";

export interface QueueSummaryProps {
  readonly waiting: number;
  readonly called: number;
  readonly inProgress: number;
  readonly finished: number;
}

/** The four counters of today's queue, each with the status badge its rows carry. */
export function QueueSummary({ waiting, called, inProgress, finished }: QueueSummaryProps) {
  const counters: ReadonlyArray<readonly [EncounterStatus, number]> = [
    ["WAITING", waiting],
    ["CALLED", called],
    ["IN_PROGRESS", inProgress],
    ["FINISHED", finished],
  ];
  return (
    <ul aria-label="Resumo da fila de hoje" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {counters.map(([status, count]) => (
        <li
          key={status}
          aria-label={`${statusLabel({ kind: "encounter", status })}: ${count}`}
          className="inline-flex items-center gap-1.5"
        >
          <StatusBadge kind="encounter" status={status} />
          <strong
            aria-hidden="true"
            className="text-sm font-semibold tabular-nums text-neutral-900"
          >
            {count}
          </strong>
        </li>
      ))}
    </ul>
  );
}

export interface NewArrivalBannerProps {
  readonly patientDisplayName: string;
  readonly queueNumber: string;
  readonly roomName: string;
  readonly onDismiss: () => void;
}

/** Polite announcement of a patient who just joined the queue. */
export function NewArrivalBanner({
  patientDisplayName,
  queueNumber,
  roomName,
  onDismiss,
}: NewArrivalBannerProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50 px-4 py-2.5 text-sm text-neutral-900">
      <p className="min-w-0">
        <span className="font-semibold">Novo paciente na fila:</span>{" "}
        <span className="font-medium">{patientDisplayName}</span>{" "}
        <span className="text-primary-800">
          (senha {queueNumber} • {roomName})
        </span>
      </p>
      <Button
        size="sm"
        variant="ghost"
        onClick={onDismiss}
        aria-label={`Dispensar aviso de chegada de ${patientDisplayName}`}
      >
        Dispensar
      </Button>
    </div>
  );
}
