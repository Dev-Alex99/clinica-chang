import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encounters } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { lockDailyQueue } from "./daily-queue-lock";
import { EncounterConflictError } from "./encounter-errors";
import { checkInEncounter } from "./encounter-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-walk-in-queue-lock",
};

/**
 * Ticket 09: a walk-in check-in takes the clinic's daily queue lock before checking that the
 * patient is not already queued, also when the request brings its own `queueNumber`, so two
 * simultaneous check-ins of one patient end in one success and one 409.
 */
describe("walk-in check-in with an explicit queue number", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let secretary: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("queues the patient once when two check-ins race, and refuses the other with 409", async () => {
    const patientId = await clinic.fixtures.patient();
    const checkIn = (queueNumber: string) => () =>
      checkInEncounter(
        clinic.scope,
        secretary,
        {
          patientId,
          professionalId: graph.professionalId,
          specialtyId: graph.specialtyId,
          roomId: graph.roomId,
          priorityLevel: "NORMAL",
          queueNumber,
        },
        CLIENT_META,
      );

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockDailyQueue(tx, new Date()),
      racers: [checkIn("X101"), checkIn("X102")],
    });

    expect(fulfilledValue(first)).toMatchObject({ queueNumber: "X101", status: "WAITING" });
    const refusal = rejectionReason(second);
    expect(refusal).toBeInstanceOf(EncounterConflictError);
    expect(refusal).toMatchObject({ statusCode: 409 });
    const queued = await databases.owner
      .select({ id: encounters.id })
      .from(encounters)
      .where(
        and(
          eq(encounters.patientId, patientId),
          eq(encounters.professionalId, graph.professionalId),
        ),
      );
    expect(queued).toHaveLength(1);
  });
});
