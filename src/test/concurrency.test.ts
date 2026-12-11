import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlatformDb } from "@/db";
import { fulfilledValue, inDatabase, raceBehindLock, rejectionReason } from "./concurrency";
import { openTestDatabases } from "./test-clinic";
import type { TestDatabases } from "./test-clinic";

describe("raceBehindLock", () => {
  let databases: TestDatabases;

  beforeAll(() => {
    databases = openTestDatabases();
  });

  afterAll(async () => {
    await databases.end();
  });

  function takeLock(db: Pick<PlatformDb, "execute">, key: number): Promise<unknown> {
    return db.execute(sql`SELECT pg_advisory_xact_lock(${key})`);
  }

  /** A call under test that waits on the advisory lock `key`, then records its turn. */
  function lockingCall(key: number, order: string[], name: string): () => Promise<string> {
    return () =>
      databases.app.transaction(async (tx) => {
        await takeLock(tx, key);
        order.push(name);
        return name;
      });
  }

  it("launches the racers while the lock is held and runs them in launch order once it is released", async () => {
    const key = randomInt(1, 2 ** 31);
    const order: string[] = [];

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: async (tx) => {
        await takeLock(tx, key);
        order.push("holder");
      },
      racers: [lockingCall(key, order, "first"), lockingCall(key, order, "second")],
    });

    expect(outcomes.map(fulfilledValue)).toEqual(["first", "second"]);
    expect(order).toEqual(["holder", "first", "second"]);
  });

  it("reports a racer's error as its outcome", async () => {
    const key = randomInt(1, 2 ** 31);

    const [outcome] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) => takeLock(tx, key),
      racers: [
        () =>
          databases.app.transaction(async (tx) => {
            await takeLock(tx, key);
            throw new Error("conflict");
          }),
      ],
    });

    expect(rejectionReason(outcome)).toBeInstanceOf(Error);
  });

  it("fails when a racer finishes without waiting on the held lock", async () => {
    const key = randomInt(1, 2 ** 31);

    await expect(
      raceBehindLock({
        observer: databases.owner,
        open: inDatabase(databases.owner),
        hold: (tx) => takeLock(tx, key),
        racers: [() => databases.app.execute(sql`SELECT 1`)],
      }),
    ).rejects.toThrow("Racer 0 finished without waiting on the held lock");
  });

  it("names the error of a racer that failed before it queued", async () => {
    const key = randomInt(1, 2 ** 31);

    await expect(
      raceBehindLock({
        observer: databases.owner,
        open: inDatabase(databases.owner),
        hold: (tx) => takeLock(tx, key),
        racers: [() => Promise.reject(new RangeError("fixture is wrong"))],
      }),
    ).rejects.toThrow(
      "Racer 0 finished without waiting on the held lock (it threw RangeError: fixture is wrong)",
    );
  });

  it("still catches a racer that skips the lock after a racer that queued two sessions", async () => {
    const key = randomInt(1, 2 ** 31);
    const order: string[] = [];

    await expect(
      raceBehindLock({
        observer: databases.owner,
        open: inDatabase(databases.owner),
        hold: (tx) => takeLock(tx, key),
        racers: [
          async () => {
            const first = lockingCall(key, order, "a")();
            const second = lockingCall(key, order, "b")();
            return Promise.all([first, second]);
          },
          () => databases.app.execute(sql`SELECT 1`),
        ],
      }),
    ).rejects.toThrow("Racer 1 finished without waiting on the held lock");
  });
});
