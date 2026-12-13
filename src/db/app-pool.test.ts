import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { afterEach, describe, expect, inject, it } from "vitest";
import { createAppPool } from "./app-pool";

/**
 * Ticket 10/01: the server's event loop stalled (a `next dev` compile, a big PDF) for longer than
 * the pool's 5 s connection timeout while requests waited for a connection. When the loop woke,
 * Node ran the expired timers before the socket I/O, so every waiting request failed with
 * "timeout exceeded when trying to connect" and answered 500, although PostgreSQL was idle.
 */
const TIMEOUT_MS = 200;
const STALL_MS = 600;

/** Blocks the event loop, as a synchronous compile or render does. */
function stallEventLoop(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // Busy-wait on purpose: nothing else runs meanwhile.
  }
}

const pools: Pool[] = [];

function openPool(): Pool {
  const pool = createAppPool({
    connectionString: inject("testDatabaseUrl"),
    max: 1,
    connectionTimeoutMillis: TIMEOUT_MS,
  });
  pools.push(pool);
  return pool;
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

describe("createAppPool", () => {
  it("answers a query that was opening a connection while the event loop stalled", async () => {
    const pool = openPool();
    const query = pool.query("SELECT 1 AS one");
    stallEventLoop(STALL_MS);
    const result = await query;
    expect(result.rows).toEqual([{ one: 1 }]);
  });

  it("hands the busy connection to a waiting query after a stall longer than the timeout", async () => {
    const pool = openPool();
    await pool.query("SELECT 1");
    const busy = pool.query("SELECT pg_sleep(0.05)");
    const waiting = pool.query("SELECT 2 AS two");
    stallEventLoop(STALL_MS);
    const [, result] = await Promise.all([busy, waiting]);
    expect(result.rows).toEqual([{ two: 2 }]);
  });

  it("opens a Drizzle transaction across a stall", async () => {
    const pool = openPool();
    const db = drizzle(pool);
    const transaction = db.transaction((tx) => tx.execute(sql`SELECT 3 AS three`));
    stallEventLoop(STALL_MS);
    const result = await transaction;
    expect(result.rows).toEqual([{ three: 3 }]);
  });

  it("still gives up when the pool stays exhausted, without a stall", async () => {
    const pool = openPool();
    const held = await pool.connect();
    try {
      await expect(pool.query("SELECT 1")).rejects.toThrow(/timeout/);
    } finally {
      held.release();
    }
  });
});
