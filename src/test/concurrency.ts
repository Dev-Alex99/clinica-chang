import type { AppDatabase, AppTransaction, PlatformDb } from "@/db";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { backendPid, blockedPidsBehind } from "./lock-waits";

/**
 * Deterministic two-writer races (CODING_STANDARDS §5.1). A plain `Promise.all` of two calls only
 * races when the timing happens to interleave them, so it passes by luck on most runs. Here the
 * test holds the lock the code under test must take, launches each call while it is held, and
 * waits until PostgreSQL reports that call queued behind the holder before launching the next.
 * The calls then run in a known order once the holder commits (or rolls back).
 */

/** One call under test. */
export type Racer = () => Promise<unknown>;

/** A racer's outcome, as `Promise.allSettled` reports it. */
export type RaceOutcome = PromiseSettledResult<unknown>;

/** Opens the holder's transaction: {@link inScope} or {@link inDatabase}. */
export type OpenTransaction<Tx> = (operation: (tx: Tx) => Promise<void>) => Promise<unknown>;

/** Holds the lock in a clinic transaction (`TenantTx`: RLS applies, the row-lock helpers accept it). */
export function inScope(scope: TenantScope): OpenTransaction<TenantTx> {
  return (operation) => scope.run(operation);
}

/** Holds the lock in a plain transaction of `db` (the owner database bypasses RLS). */
export function inDatabase(db: AppDatabase): OpenTransaction<AppTransaction> {
  return (operation) => db.transaction(operation);
}

export interface RaceBehindLockOptions<Tx> {
  /** Connection used to watch `pg_stat_activity` (the owner database in tests). */
  readonly observer: Pick<PlatformDb, "execute">;
  /** Opens the holder's transaction, on a connection of its own. */
  readonly open: OpenTransaction<Tx>;
  /** Takes the lock (and may write what a racing call would have written) inside the holder. */
  readonly hold: (tx: Tx) => Promise<unknown>;
  /** The calls under test, launched in this order; each must queue behind the holder. */
  readonly racers: readonly Racer[];
  /** How long a racer may take to queue before the test fails (default 4 s). */
  readonly timeoutMs?: number;
}

/** How long the set of new waiting sessions must stay unchanged before it is credited to a racer. */
const SETTLE_MS = 50;
const POLL_MS = 10;

function describeReason(reason: unknown): string {
  return reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
}

/**
 * Waits until racer `index` has queued: at least one session not credited to an earlier racer waits
 * behind the holder, and that set has stayed the same for {@link SETTLE_MS}, so a racer that queues
 * two sessions at once is credited with both. Returns the sessions now credited to racers.
 */
async function waitUntilQueued(
  observer: Pick<PlatformDb, "execute">,
  holderPid: number,
  credited: ReadonlySet<number>,
  outcome: () => RaceOutcome | undefined,
  index: number,
  timeoutMs: number,
): Promise<Set<number>> {
  const deadline = Date.now() + timeoutMs;
  let pending: { readonly key: string; readonly since: number } | undefined;
  for (;;) {
    const blocked = await blockedPidsBehind(observer, holderPid);
    const fresh = blocked.filter((pid) => !credited.has(pid));
    if (fresh.length > 0) {
      const key = fresh.join(",");
      if (pending?.key !== key) {
        pending = { key, since: Date.now() };
      } else if (Date.now() - pending.since >= SETTLE_MS) {
        return new Set([...credited, ...blocked]);
      }
    } else {
      pending = undefined;
      const settled = outcome();
      if (settled !== undefined) {
        const why =
          settled.status === "rejected"
            ? ` (it threw ${describeReason(settled.reason)})`
            : ": it never takes that lock";
        throw new Error(`Racer ${index} finished without waiting on the held lock${why}`);
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Racer ${index} did not queue behind backend ${holderPid} within ${timeoutMs} ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Holds a lock in a transaction of its own, launches `racers` one by one while it is held (each
 * must be seen waiting on it), releases it and returns every racer's outcome in launch order.
 * A racer that never waits on the lock fails the test, so a path that skips the lock is caught.
 *
 * Racers are told apart by the backend PIDs that wait behind the holder: each must add a session
 * no earlier racer was credited with. A racer may queue several sessions if it queues them
 * together (within {@link SETTLE_MS}); one it queues later would be credited to the next racer, so
 * keep one racer to one call that takes the lock.
 */
export async function raceBehindLock<Tx extends Pick<PlatformDb, "execute">>(
  options: RaceBehindLockOptions<Tx>,
): Promise<RaceOutcome[]> {
  const { observer, open, hold, racers, timeoutMs = 4_000 } = options;
  const launched: Promise<RaceOutcome>[] = [];

  try {
    await open(async (tx) => {
      await hold(tx);
      const holderPid = await backendPid(tx);
      let credited: ReadonlySet<number> = new Set();
      for (const [index, racer] of racers.entries()) {
        let outcome: RaceOutcome | undefined;
        launched.push(
          racer().then(
            (value): RaceOutcome => (outcome = { status: "fulfilled", value }),
            (reason: unknown): RaceOutcome => (outcome = { status: "rejected", reason }),
          ),
        );
        credited = await waitUntilQueued(
          observer,
          holderPid,
          credited,
          () => outcome,
          index,
          timeoutMs,
        );
      }
    });
  } finally {
    // Never leave a racer running past the test, whatever happened to the holder.
    await Promise.all(launched);
  }

  return Promise.all(launched);
}

/** The value of a racer that succeeded, or the test fails naming the error it threw. */
export function fulfilledValue(outcome: RaceOutcome | undefined): unknown {
  if (outcome?.status !== "fulfilled") {
    const reason: unknown = outcome?.reason;
    throw new Error(
      `Expected the racer to succeed, it threw ${reason instanceof Error ? reason.name : String(reason)}`,
    );
  }
  return outcome.value;
}

/** The error a racer threw, or the test fails because it succeeded. */
export function rejectionReason(outcome: RaceOutcome | undefined): unknown {
  if (outcome?.status !== "rejected") {
    throw new Error("Expected the racer to fail, it succeeded");
  }
  return outcome.reason;
}
