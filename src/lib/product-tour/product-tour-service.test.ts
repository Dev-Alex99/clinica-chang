import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { userRoles } from "@/db/schema";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { secretaryActor } from "@/test/test-actors";
import {
  CURRENT_PRODUCT_TOUR_VERSION,
  getProductTourState,
  ProductTourMembershipError,
  recordProductTourOutcome,
} from "./product-tour-service";

describe("product tour progress (spec 07, ticket 03)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("offers the tour to an account that has neither completed nor skipped it in the clinic", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });

    const state = await getProductTourState(clinicA.scope, secretaryActor(userId));

    expect(state).toEqual({
      shouldOffer: true,
      outcome: null,
      version: CURRENT_PRODUCT_TOUR_VERSION,
    });
  });

  it("stops offering it once completed or skipped, per account and clinic", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    await clinicB.fixtures.member(userId, { roles: ["SECRETARY"] });
    const other = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);

    const recorded = await recordProductTourOutcome(clinicA.scope, actor, {
      outcome: "DISMISSED",
    });

    expect(recorded).toEqual({
      shouldOffer: false,
      outcome: "DISMISSED",
      version: CURRENT_PRODUCT_TOUR_VERSION,
    });
    expect(await getProductTourState(clinicA.scope, actor)).toEqual(recorded);
    // Another clinic of the same account, and another account of the same clinic, still get it.
    expect((await getProductTourState(clinicB.scope, actor)).shouldOffer).toBe(true);
    expect((await getProductTourState(clinicA.scope, secretaryActor(other))).shouldOffer).toBe(
      true,
    );

    const reviewed = await recordProductTourOutcome(clinicA.scope, actor, {
      outcome: "COMPLETED",
    });
    expect(reviewed.outcome).toBe("COMPLETED");
    expect(reviewed.shouldOffer).toBe(false);
  });

  it("keeps a completed tour completed when a later review of it is skipped", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);
    await recordProductTourOutcome(clinicA.scope, actor, { outcome: "COMPLETED" });

    const skippedReview = await recordProductTourOutcome(clinicA.scope, actor, {
      outcome: "DISMISSED",
    });

    expect(skippedReview).toEqual({
      shouldOffer: false,
      outcome: "COMPLETED",
      version: CURRENT_PRODUCT_TOUR_VERSION,
    });
    expect(await getProductTourState(clinicA.scope, actor)).toEqual(skippedReview);
  });

  it("records a skip of a newer tour over an older version's completion", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);
    await recordProductTourOutcome(clinicA.scope, actor, { outcome: "COMPLETED" });
    await clinicA.scope.run((tx) =>
      tx.execute(
        sql`UPDATE product_tour_progress SET tour_version = ${CURRENT_PRODUCT_TOUR_VERSION - 1} WHERE user_id = ${userId}`,
      ),
    );

    const skipped = await recordProductTourOutcome(clinicA.scope, actor, { outcome: "DISMISSED" });

    expect(skipped).toEqual({
      shouldOffer: false,
      outcome: "DISMISSED",
      version: CURRENT_PRODUCT_TOUR_VERSION,
    });
  });

  it("refuses an outcome it does not know", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });

    await expect(
      recordProductTourOutcome(clinicA.scope, secretaryActor(userId), { outcome: "LATER" }),
    ).rejects.toMatchObject({ name: "ZodError" });
  });

  it("offers the tour again when the stored version is older than the current one", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);
    await recordProductTourOutcome(clinicA.scope, actor, { outcome: "COMPLETED" });
    await clinicA.scope.run((tx) =>
      tx.execute(
        sql`UPDATE product_tour_progress SET tour_version = ${CURRENT_PRODUCT_TOUR_VERSION - 1} WHERE user_id = ${userId}`,
      ),
    );

    const state = await getProductTourState(clinicA.scope, actor);

    expect(state.shouldOffer).toBe(true);
    expect(state.outcome).toBe("COMPLETED");
  });

  it("keeps one row when two first outcomes race (both succeed)", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinicA.scope),
      hold: (tx) => tx.execute(sql`SELECT 1 FROM user_roles WHERE user_id = ${userId} FOR UPDATE`),
      racers: [
        () => recordProductTourOutcome(clinicA.scope, actor, { outcome: "COMPLETED" }),
        () => recordProductTourOutcome(clinicA.scope, actor, { outcome: "DISMISSED" }),
      ],
    });

    expect(fulfilledValue(outcomes[0])).toMatchObject({ shouldOffer: false });
    expect(fulfilledValue(outcomes[1])).toMatchObject({ shouldOffer: false });
    const rows = await clinicA.scope.run((tx) =>
      tx.execute(
        sql`SELECT count(*)::int AS n FROM product_tour_progress WHERE user_id = ${userId}`,
      ),
    );
    expect(rows.rows[0]).toEqual({ n: 1 });
    // Whichever wrote last, a completion is never overwritten by a skip.
    expect((await getProductTourState(clinicA.scope, actor)).outcome).toBe("COMPLETED");
  });

  it("answers a conflict when the membership is removed while the outcome is written", async () => {
    const userId = await clinicA.fixtures.user({ roles: ["SECRETARY"] });
    const actor = secretaryActor(userId);

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinicA.scope),
      hold: (tx) => tx.delete(userRoles).where(eq(userRoles.userId, userId)),
      racers: [() => recordProductTourOutcome(clinicA.scope, actor, { outcome: "COMPLETED" })],
    });

    const error = rejectionReason(outcomes[0]);
    expect(error).toBeInstanceOf(ProductTourMembershipError);
    expect(error).toMatchObject({ statusCode: 409 });
  });
});
