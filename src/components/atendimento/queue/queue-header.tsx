import { Button } from "@/components/ui/button";
import { LockIcon, MegaphoneIcon, RotateCcwIcon } from "@/components/ui/icons";
import { Panel } from "@/components/ui/panel";
import { formatBahiaTime } from "./queue-presentation";
import { QueueSummary } from "./queue-summary";
import type { QueueSummaryProps } from "./queue-summary";

export interface QueueHeaderProps {
  readonly counts: QueueSummaryProps;
  /** The room of the professional's current or next patient. */
  readonly roomName: string | null;
  readonly lastSyncedAt: string | null;
  readonly isPsychologist: boolean;
  /** Someone waits and no transition is running: "Chamar próximo" works. */
  readonly canCallNext: boolean;
  readonly isRefreshing: boolean;
  readonly onCallNext: () => void;
  readonly onRefresh: () => void;
}

/**
 * "Minha fila hoje": the day's counters and the page's one "Chamar próximo" (spec 05, ticket 07),
 * with its `Alt+C` shortcut shown only while it works.
 */
export function QueueHeader({
  counts,
  roomName,
  lastSyncedAt,
  isPsychologist,
  canCallNext,
  isRefreshing,
  onCallNext,
  onRefresh,
}: QueueHeaderProps) {
  return (
    <Panel
      title="Minha fila hoje"
      actions={
        <Button
          variant="primary"
          data-tour="call-next"
          icon={<MegaphoneIcon size="sm" />}
          disabled={!canCallNext}
          onClick={onCallNext}
        >
          Chamar próximo
          {/* Dimmed on a disabled button, the hint would fail the contrast check: shown only when it works. */}
          {canCallNext && (
            <kbd className="hidden rounded-sm bg-primary-800 px-1.5 py-0.5 font-mono text-xs font-medium text-white sm:inline">
              Alt+C
            </kbd>
          )}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <QueueSummary {...counts} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600">
          {roomName !== null && (
            <strong className="font-medium text-neutral-800">{roomName}</strong>
          )}
          {lastSyncedAt !== null && <span>Atualizado às {formatBahiaTime(lastSyncedAt)}</span>}
          {isPsychologist && (
            <span className="inline-flex items-center gap-1 rounded-full border border-accent-200 bg-accent-50 px-2 py-0.5 font-medium text-accent-800">
              <LockIcon size="sm" />
              Sigilo psicológico (CRP)
            </span>
          )}
          <span className="ml-auto">
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcwIcon size="sm" />}
              loading={isRefreshing}
              onClick={onRefresh}
            >
              Atualizar
            </Button>
          </span>
        </div>
      </div>
    </Panel>
  );
}
