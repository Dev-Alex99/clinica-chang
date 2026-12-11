import { sql } from "drizzle-orm";
import type { PlatformDb } from "@/db";

/**
 * Deterministic race tests: instead of sleeping and hoping the other transaction got there, a test
 * holds a lock in its own session and waits until PostgreSQL reports the expected sessions queued
 * behind it. `pg_blocking_pids` is followed transitively, so a session waiting on a session that
 * waits on the holder counts too.
 */
export async function backendPid(tx: Pick<PlatformDb, "execute">): Promise<number> {
  const result = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
  const pid = result.rows[0]?.pid;
  if (pid === undefined) {
    throw new Error("pg_backend_pid() returned no row");
  }
  return pid;
}

/** Backend PIDs of the sessions waiting, directly or through another waiter, on `holderPid`. */
export async function blockedPidsBehind(
  observer: Pick<PlatformDb, "execute">,
  holderPid: number,
): Promise<number[]> {
  const result = await observer.execute<{ pid: number }>(sql`
    WITH RECURSIVE blocked(pid) AS (
      SELECT activity.pid FROM pg_stat_activity activity
       WHERE ${holderPid}::int = ANY (pg_blocking_pids(activity.pid))
      UNION
      SELECT activity.pid FROM pg_stat_activity activity
        JOIN blocked ON blocked.pid = ANY (pg_blocking_pids(activity.pid))
    )
    SELECT pid FROM blocked ORDER BY pid`);
  return result.rows.map((row) => row.pid);
}

export async function countBlockedBehind(
  observer: Pick<PlatformDb, "execute">,
  holderPid: number,
): Promise<number> {
  return (await blockedPidsBehind(observer, holderPid)).length;
}

/**
 * Resolves once at least `count` sessions wait, directly or through another waiter, on a lock the
 * session `holderPid` holds. Rejects after `timeoutMs`, so a test whose racer never queued fails
 * loudly instead of passing by luck.
 */
export async function waitUntilBlockedBehind(
  observer: PlatformDb,
  holderPid: number,
  count = 1,
  timeoutMs = 4_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await countBlockedBehind(observer, holderPid)) < count) {
    if (Date.now() > deadline) {
      throw new Error(`Expected ${count} session(s) blocked behind backend ${holderPid}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
