import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { rateLimitCounters } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createPostgresRateLimitStore, rateLimitKey } from "./rate-limit-store";

const TEN_MINUTES_MS = 10 * 60_000;
// Window-aligned instant in the future, so pruning by concurrent runs (real clock) never touches these rows.
const WINDOW_START_MS = (Math.floor(Date.now() / TEN_MINUTES_MS) + 1) * TEN_MINUTES_MS;

function uniqueSubject(): string {
  return `subject-${generateUuidV7()}`;
}

describe("Postgres rate limit store", () => {
  let poolA: Pool;
  let poolB: Pool;
  let dbA: AppDatabase;
  let dbB: AppDatabase;

  beforeAll(() => {
    poolA = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    poolB = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    dbA = drizzle(poolA, { schema });
    dbB = drizzle(poolB, { schema });
  });

  afterAll(async () => {
    await poolA.end();
    await poolB.end();
  });

  it("shares one limit between two store instances on the same database", async () => {
    const clock = () => new Date(WINDOW_START_MS + 30_000);
    const storeA = createPostgresRateLimitStore(dbA, { now: clock });
    const storeB = createPostgresRateLimitStore(dbB, { now: clock });
    const key = rateLimitKey("POST /api/public/termo/[token]/sign", uniqueSubject());
    const rule = { maxRequests: 3, windowMs: TEN_MINUTES_MS };

    expect((await storeA.consume(key, rule)).allowed).toBe(true);
    expect((await storeB.consume(key, rule)).allowed).toBe(true);
    expect((await storeA.consume(key, rule)).allowed).toBe(true);

    const blocked = await storeB.consume(key, rule);
    expect(blocked).toEqual({ allowed: false, count: 4, remaining: 0, retryAfterSeconds: 570 });
  });

  it("starts a fresh count in the next window", async () => {
    let nowMs = WINDOW_START_MS + 599_000;
    const store = createPostgresRateLimitStore(dbA, { now: () => new Date(nowMs) });
    const key = rateLimitKey("GET /api/public/cep/[cep]", uniqueSubject());
    const rule = { maxRequests: 1, windowMs: TEN_MINUTES_MS };

    expect(await store.consume(key, rule)).toEqual({
      allowed: true,
      count: 1,
      remaining: 0,
      retryAfterSeconds: 0,
    });
    expect(await store.consume(key, rule)).toEqual({
      allowed: false,
      count: 2,
      remaining: 0,
      retryAfterSeconds: 1,
    });

    nowMs = WINDOW_START_MS + TEN_MINUTES_MS;
    expect((await store.consume(key, rule)).allowed).toBe(true);
  });

  it("keeps counters for different routes and subjects independent", async () => {
    const store = createPostgresRateLimitStore(dbA, { now: () => new Date(WINDOW_START_MS) });
    const rule = { maxRequests: 1, windowMs: TEN_MINUTES_MS };
    const subject = uniqueSubject();

    expect((await store.consume(rateLimitKey("login", subject), rule)).allowed).toBe(true);
    expect((await store.consume(rateLimitKey("tv-pairing", subject), rule)).allowed).toBe(true);
    expect((await store.consume(rateLimitKey("login", uniqueSubject()), rule)).allowed).toBe(true);
    expect((await store.consume(rateLimitKey("login", subject), rule)).allowed).toBe(false);
  });

  it("derives keys as the SHA-256 of route and subject, never the subject in clear", () => {
    const key = rateLimitKey("GET /api/public/cep/[cep]", "198.51.100.7");

    expect(key).toBe(
      createHash("sha256").update("GET /api/public/cep/[cep]\u0000198.51.100.7").digest("hex"),
    );
    expect(key).not.toContain("198.51.100.7");
  });

  it("prunes expired counters when it opens a new window", async () => {
    const rule = { maxRequests: 5, windowMs: 60_000 };
    const staleKey = rateLimitKey("stale", uniqueSubject());
    // Seeded directly: a store opening this long-expired window would prune it at once.
    await dbA.insert(rateLimitCounters).values({
      keyHash: staleKey,
      windowStart: new Date(Date.UTC(2020, 0, 1, 12, 0)),
      hits: 2,
      expiresAt: new Date(Date.UTC(2020, 0, 1, 12, 1)),
    });

    const presentStore = createPostgresRateLimitStore(dbA);
    await presentStore.consume(rateLimitKey("fresh", uniqueSubject()), rule);

    // Back in that long-expired window, the counter starts over because it was pruned.
    const pastStore = createPostgresRateLimitStore(dbA, {
      now: () => new Date(Date.UTC(2020, 0, 1, 12, 0, 30)),
    });
    expect((await pastStore.consume(staleKey, rule)).count).toBe(1);
  });

  it("never prunes a live counter because another instance's clock runs ahead", async () => {
    const rule = { maxRequests: 5, windowMs: 60_000 };
    const key = rateLimitKey("skewed", uniqueSubject());
    const store = createPostgresRateLimitStore(dbA, { now: () => new Date(WINDOW_START_MS + 30_000) });
    await store.consume(key, rule);

    const aheadStore = createPostgresRateLimitStore(dbB, {
      now: () => new Date(WINDOW_START_MS + 24 * 60 * 60_000),
    });
    await aheadStore.consume(rateLimitKey("fresh", uniqueSubject()), rule);

    expect((await store.consume(key, rule)).count).toBe(2);
  });

  it("never waits on expired counters that another instance is pruning", async () => {
    const rule = { maxRequests: 5, windowMs: 60_000 };
    const staleKey = rateLimitKey("stale-locked", uniqueSubject());
    // Seeded directly: a store opening this long-expired window would prune it at once.
    await dbB.insert(rateLimitCounters).values({
      keyHash: staleKey,
      windowStart: new Date(Date.UTC(2020, 0, 1, 12, 0)),
      hits: 1,
      expiresAt: new Date(Date.UTC(2020, 0, 1, 12, 1)),
    });
    const presentStore = createPostgresRateLimitStore(dbA);

    let consumed: Promise<"consumed"> | undefined;
    const outcome = await dbB.transaction(async (tx) => {
      // Another instance is midway through pruning the stale counter, holding its row lock.
      await tx.delete(rateLimitCounters).where(eq(rateLimitCounters.keyHash, staleKey));
      const pruner = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      const prunerPid = pruner.rows[0]?.pid;

      let settled = false;
      consumed = presentStore
        .consume(rateLimitKey("fresh", uniqueSubject()), rule)
        .then(() => "consumed" as const);
      // Resolves as soon as any session waits on the pruner's lock.
      const blocked = (async (): Promise<"blocked" | "not blocked"> => {
        while (!settled) {
          const waiting = await dbA.execute<{ waiting: number }>(
            sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE ${prunerPid}::int = ANY (pg_blocking_pids(pid))`,
          );
          if ((waiting.rows[0]?.waiting ?? 0) > 0) {
            return "blocked";
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return "not blocked";
      })();

      const first = await Promise.race([consumed, blocked]);
      settled = true;
      await blocked;
      return first;
    });
    await consumed;

    expect(outcome).toBe("consumed");
  });

  it("rejects invalid rules", async () => {
    const store = createPostgresRateLimitStore(dbA);
    const key = rateLimitKey("invalid", uniqueSubject());

    await expect(store.consume(key, { maxRequests: 0, windowMs: 60_000 })).rejects.toThrow(
      RangeError,
    );
    await expect(store.consume(key, { maxRequests: 5, windowMs: 0 })).rejects.toThrow(RangeError);
  });
});
