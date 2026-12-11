import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { encounters } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import {
  checkInEncounter,
  EncounterNotFoundError,
  EncounterValidationError,
  listEncounters,
  reassignEncounter,
  transitionEncounter,
} from "./encounter-service";
import { QueueSseHub } from "./sse-hub";
import type { QueueEventPayload } from "./sse-hub";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-queue-tenancy",
};
const EVENT_TIMEOUT_MS = 5_000;

function secretary(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    activeRole: "SECRETARY",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

function waitForEvent(
  received: readonly QueueEventPayload[],
  encounterId: string,
): Promise<QueueEventPayload> {
  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const poll = (): void => {
      const event = received.find((candidate) => candidate.encounterId === encounterId);
      if (event !== undefined) {
        resolve(event);
      } else if (Date.now() > deadline) {
        reject(new Error(`No queue event for encounter ${encounterId}`));
      } else {
        setTimeout(poll, 20);
      }
    };
    poll();
  });
}

describe("queue and SSE per clinic (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let graphB: EncounterGraph;
  let secretaryA: AuthActor;
  let secretaryB: AuthActor;
  let hub: QueueSseHub;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    graphB = await clinicB.fixtures.encounterGraph();
    secretaryA = secretary(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    secretaryB = secretary(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));
    hub = new QueueSseHub({ connectionString: inject("testDatabaseUrl") });
  });

  afterAll(async () => {
    await hub.close();
    await databases.end();
  });

  it("delivers a check-in in clinic A to A's subscribers and never to B's", async () => {
    const receivedByA: QueueEventPayload[] = [];
    const receivedByB: QueueEventPayload[] = [];
    const unsubscribeA = hub.subscribe(clinicA.clinicId, (event) => receivedByA.push(event));
    const unsubscribeB = hub.subscribe(clinicB.clinicId, (event) => receivedByB.push(event));
    await hub.ensureListening();

    try {
      const checkedIn = await checkInEncounter(
        clinicA.scope,
        secretaryA,
        {
          patientId: await clinicA.fixtures.patient(),
          professionalId: graphA.professionalId,
          specialtyId: graphA.specialtyId,
          roomId: graphA.roomId,
          priorityLevel: "NORMAL",
        },
        CLIENT_META,
      );

      const event = await waitForEvent(receivedByA, checkedIn.id);
      expect(event.type).toBe("ENCOUNTER_CREATED");
      expect(event.clinicId).toBe(clinicA.clinicId);
      // One LISTEN connection dispatches each notification to every matching subscriber at once.
      expect(receivedByB).toEqual([]);
    } finally {
      unsubscribeA();
      unsubscribeB();
    }
  });

  it("refuses a walk-in in clinic A for a patient, room or professional of clinic B and creates nothing", async () => {
    const patientA = await clinicA.fixtures.patient();
    const valid = {
      patientId: patientA,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
      priorityLevel: "NORMAL" as const,
    };

    for (const foreign of [
      { patientId: graphB.patientId },
      { roomId: graphB.roomId },
      { professionalId: graphB.professionalId },
      { specialtyId: graphB.specialtyId },
    ]) {
      await expect(
        checkInEncounter(clinicA.scope, secretaryA, { ...valid, ...foreign }, CLIENT_META),
      ).rejects.toBeInstanceOf(EncounterValidationError);
    }

    const created = await databases.owner
      .select({ id: encounters.id })
      .from(encounters)
      .where(eq(encounters.patientId, graphB.patientId));
    expect(created.map((row) => row.id)).toEqual([graphB.encounterId]);
  });

  it("hides clinic A's queue from clinic B, which gets NotFound on A's encounter", async () => {
    const queueB = await listEncounters(clinicB.scope, secretaryB, {});
    expect(queueB.map((item) => item.id)).not.toContain(graphA.encounterId);
    expect(queueB.map((item) => item.id)).toContain(graphB.encounterId);

    await expect(
      transitionEncounter(
        clinicB.scope,
        secretaryB,
        graphA.encounterId,
        { targetStatus: "CALLED", version: 1 },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);

    await expect(
      reassignEncounter(
        clinicB.scope,
        secretaryB,
        graphA.encounterId,
        { roomId: graphB.roomId, version: 1 },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);

    const [untouched] = await databases.owner
      .select({ status: encounters.status, version: encounters.version, roomId: encounters.roomId })
      .from(encounters)
      .where(eq(encounters.id, graphA.encounterId));
    expect(untouched).toEqual({ status: "WAITING", version: 1, roomId: graphA.roomId });
  });

  it("refuses to reassign an encounter of clinic A to a room or professional of clinic B", async () => {
    for (const foreign of [{ roomId: graphB.roomId }, { professionalId: graphB.professionalId }]) {
      await expect(
        reassignEncounter(
          clinicA.scope,
          secretaryA,
          graphA.encounterId,
          { ...foreign, version: 1 },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(EncounterValidationError);
    }
  });
});
