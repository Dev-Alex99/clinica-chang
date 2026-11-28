import type { EncounterPriority, EncounterStatus } from "@/db/schema/enums";

/**
 * Allowed state transitions for `encounters.status` (docs/04-casos-de-uso-y-flujos.md).
 *
 * - WAITING -> CALLED, CANCELLED, NO_SHOW
 * - CALLED -> IN_PROGRESS, WAITING (return to waiting), NO_SHOW, CANCELLED
 * - IN_PROGRESS -> FINISHED
 * - FINISHED, CANCELLED, NO_SHOW -> terminal (no outgoing transitions)
 */
export const ENCOUNTER_TRANSITIONS: Readonly<
  Record<EncounterStatus, readonly EncounterStatus[]>
> = {
  WAITING: ["CALLED", "CANCELLED", "NO_SHOW"],
  CALLED: ["IN_PROGRESS", "WAITING", "NO_SHOW", "CANCELLED"],
  IN_PROGRESS: ["FINISHED"],
  FINISHED: [],
  CANCELLED: [],
  NO_SHOW: [],
} as const;

export const REASSIGNABLE_ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  "WAITING",
  "CALLED",
] as const;

export const TERMINAL_ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  "FINISHED",
  "CANCELLED",
  "NO_SHOW",
] as const;

/**
 * Priority rank aligned with Brazilian legislation:
 * - URGENT (0): Clinical urgency
 * - PRIORITY_LEGAL (1): Lei nº 10.048/2000, Estatuto do Idoso (10.741/2003),
 *   Lei nº 13.466/2017 (80+, 60+, pregnant, nursing, PCD, TEA)
 * - NORMAL (2): Standard FIFO queue
 *
 * Lower numeric rank means higher queue priority.
 */
export const ENCOUNTER_PRIORITY_RANK: Readonly<Record<EncounterPriority, number>> = {
  URGENT: 0,
  PRIORITY_LEGAL: 1,
  NORMAL: 2,
} as const;

/**
 * Typed domain error thrown when an encounter state transition or reassignment
 * violates the encounter lifecycle state machine (HTTP 422 Unprocessable Entity).
 */
export class InvalidTransitionError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "INVALID_TRANSITION" as const;
  public readonly from: EncounterStatus;
  public readonly to: EncounterStatus;
  public readonly userMessagePtBr: string;

  constructor(from: EncounterStatus, to: EncounterStatus, userMessagePtBr?: string) {
    super(`Invalid encounter transition from ${from} to ${to}`);
    this.name = "InvalidTransitionError";
    this.from = from;
    this.to = to;
    this.userMessagePtBr =
      userMessagePtBr ??
      "Transição de status inválida para o estado atual deste atendimento.";
  }
}

export function getAllowedEncounterTransitions(
  from: EncounterStatus,
): readonly EncounterStatus[] {
  return ENCOUNTER_TRANSITIONS[from];
}

export function canTransitionEncounter(
  from: EncounterStatus,
  to: EncounterStatus,
): boolean {
  return ENCOUNTER_TRANSITIONS[from].includes(to);
}

export function assertValidEncounterTransition(
  from: EncounterStatus,
  to: EncounterStatus,
): void {
  if (!canTransitionEncounter(from, to)) {
    throw new InvalidTransitionError(from, to);
  }
}

export function canReassignEncounter(status: EncounterStatus): boolean {
  return REASSIGNABLE_ENCOUNTER_STATUSES.includes(status);
}

export function isTerminalEncounterStatus(status: EncounterStatus): boolean {
  return TERMINAL_ENCOUNTER_STATUSES.includes(status);
}

export function getEncounterPriorityRank(priority: EncounterPriority): number {
  return ENCOUNTER_PRIORITY_RANK[priority];
}

export interface QueueSortableEncounter {
  readonly priorityLevel: EncounterPriority;
  readonly checkedInAt: Date | string;
  readonly id?: string;
}

function toTimestampMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/**
 * Comparator ordering clinic queue encounters by:
 * 1. Brazilian legal & clinical priority (`URGENT` < `PRIORITY_LEGAL` < `NORMAL`)
 * 2. FIFO by `checkedInAt` ascending (earliest check-in first)
 * 3. Deterministic tie-breaker by `id` when present
 */
export function compareQueueEncounters(
  a: QueueSortableEncounter,
  b: QueueSortableEncounter,
): number {
  const rankDiff =
    ENCOUNTER_PRIORITY_RANK[a.priorityLevel] - ENCOUNTER_PRIORITY_RANK[b.priorityLevel];
  if (rankDiff !== 0) {
    return rankDiff;
  }

  const timeDiff = toTimestampMs(a.checkedInAt) - toTimestampMs(b.checkedInAt);
  if (timeDiff !== 0) {
    return timeDiff;
  }

  if (a.id !== undefined && b.id !== undefined) {
    return a.id.localeCompare(b.id);
  }

  return 0;
}

/**
 * Returns a new array of encounters sorted by priority and FIFO `checkedInAt`.
 */
export function sortEncounterQueue<T extends QueueSortableEncounter>(
  items: readonly T[],
): T[] {
  return [...items].sort(compareQueueEncounters);
}
