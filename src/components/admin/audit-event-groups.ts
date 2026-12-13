import { canonicalAuditAction } from "@/lib/audit/audit-action-categories";

/** The fields of an audit event that decide whether it repeats the one before it. */
export interface GroupableAuditEvent {
  readonly id: string;
  readonly actorId: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly patientId: string | null;
  readonly createdAt: string;
}

/** A run of consecutive repeats, newest first, shown as one expandable row of the console. */
export interface AuditEventGroup<T extends GroupableAuditEvent> {
  readonly events: readonly [T, ...T[]];
  readonly newest: T;
  readonly oldest: T;
}

function repeats(previous: GroupableAuditEvent, next: GroupableAuditEvent): boolean {
  return (
    previous.actorId === next.actorId &&
    (canonicalAuditAction(previous.action) ?? previous.action) ===
      (canonicalAuditAction(next.action) ?? next.action) &&
    previous.resourceType === next.resourceType &&
    previous.resourceId === next.resourceId &&
    previous.patientId === next.patientId
  );
}

/**
 * Joins consecutive events of the same person, action and resource (09/04). A view of the page
 * only: every event stays in exactly one group, in the order received, so nothing is hidden.
 */
export function groupConsecutiveAuditEvents<T extends GroupableAuditEvent>(
  events: readonly T[],
): AuditEventGroup<T>[] {
  const runs: [T, ...T[]][] = [];
  for (const item of events) {
    const current = runs.at(-1);
    if (current !== undefined && repeats(current[current.length - 1] ?? current[0], item)) {
      current.push(item);
    } else {
      runs.push([item]);
    }
  }
  return runs.map((run) => ({
    events: run,
    newest: run[0],
    oldest: run[run.length - 1] ?? run[0],
  }));
}
