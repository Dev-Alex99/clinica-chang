import type { AppDatabase, AppTransaction, PlatformDb } from "@/db";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { backendPid, countBlockedBehind } from "./lock-waits";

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

async function waitUntilQueued(
  observer: Pick<PlatformDb, "execute">,
  holderPid: number,
  count: number,
  settled: () => boolean,
  index: number,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await countBlockedBehind(observer, holderPid)) < count) {
    if (settled()) {
      throw new Error(`Racer ${index} finished without waiting on the held lock: it never takes that lock`);
    }
    if (Date.now() > deadline) {
      throw new Error(`Racer ${index} did not queue behind backend ${holderPid} within ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Holds a lock in a transaction of its own, launches `racers` one by one while it is held (each
 * must be seen waiting on it), releases it and returns every racer's outcome in launch order.
 * A racer that never waits on the lock fails the test, so a path that skips the lock is caught.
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
      for (const [index, racer] of racers.entries()) {
        let done = false;
        launched.push(
          racer().then(
            (value): RaceOutcome => {
              done = true;
              return { status: "fulfilled", value };
            },
            (reason: unknown): RaceOutcome => {
              done = true;
              return { status: "rejected", reason };
            },
          ),
        );
        await waitUntilQueued(observer, holderPid, index + 1, () => done, index, timeoutMs);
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
    throw new Error(`Expected the racer to succeed, it threw ${reason instanceof Error ? reason.name : String(reason)}`);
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
