import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, rooms } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { lockClinicCatalog } from "@/db/row-locks";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  AdminResourceInUseError,
  RoomAlreadyExistsError,
  RoomNotFoundError,
} from "./clinic-catalog-errors";
import { createRoom, deleteRoom, toggleRoomActive, updateRoom } from "./rooms-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-rooms-service",
};

function actorOf(userId: string, role: Role): AuthActor {
  return {
    userId,
    roles: [role],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("rooms belong to one clinic (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminB: AuthActor;
  let secretaryA: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    adminB = actorOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    secretaryA = actorOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
  });

  afterAll(async () => {
    await databases.end();
  });

  async function roomOfB(): Promise<{
    readonly id: string;
    readonly namePt: string;
    readonly isActive: boolean;
  }> {
    const room = await createRoom(
      clinicB.scope,
      adminB,
      { name: `Sala B ${Date.now()}` },
      clientMeta,
    );
    return { id: room.id, namePt: room.namePt, isActive: room.isActive };
  }

  async function readRoomOfB(id: string) {
    const [row] = await clinicB.scope.run((tx) => tx.select().from(rooms).where(eq(rooms.id, id)));
    return row;
  }

  it("lets two clinics each have a room CONS-01, but not twice in the same clinic", async () => {
    const inA = await createRoom(
      clinicA.scope,
      adminA,
      { name: "Consultório 1", code: "CONS-01" },
      clientMeta,
    );
    const inB = await createRoom(
      clinicB.scope,
      adminB,
      { name: "Consultório 1", code: "CONS-01" },
      clientMeta,
    );

    expect(inA.code).toBe("CONS-01");
    expect(inB.code).toBe("CONS-01");
    await expect(
      createRoom(clinicA.scope, adminA, { name: "Outro consultório", code: "CONS-01" }, clientMeta),
    ).rejects.toBeInstanceOf(RoomAlreadyExistsError);

    const listedInA = await clinicA.scope.run((tx) => tx.select({ id: rooms.id }).from(rooms));
    expect(listedInA.map((room) => room.id)).toContain(inA.id);
    expect(listedInA.map((room) => room.id)).not.toContain(inB.id);
  });

  it("answers NotFound for a room of another clinic and leaves it untouched", async () => {
    const room = await roomOfB();

    await expect(
      updateRoom(clinicA.scope, adminA, room.id, { name: "Invadida" }, clientMeta),
    ).rejects.toBeInstanceOf(RoomNotFoundError);
    await expect(
      toggleRoomActive(clinicA.scope, adminA, room.id, false, clientMeta),
    ).rejects.toBeInstanceOf(RoomNotFoundError);
    await expect(deleteRoom(clinicA.scope, adminA, room.id, clientMeta)).rejects.toBeInstanceOf(
      RoomNotFoundError,
    );

    expect(await readRoomOfB(room.id)).toMatchObject({ namePt: room.namePt, isActive: true });
  });

  it("edits, deactivates and deletes its own rooms with an audit trail in the clinic", async () => {
    const room = await createRoom(clinicA.scope, adminA, { name: "Sala de Curativos" }, clientMeta);

    const renamed = await updateRoom(
      clinicA.scope,
      adminA,
      room.id,
      { name: "Sala de Procedimentos" },
      clientMeta,
    );
    expect(renamed.namePt).toBe("Sala de Procedimentos");
    expect(
      (await toggleRoomActive(clinicA.scope, adminA, room.id, false, clientMeta)).isActive,
    ).toBe(false);
    expect((await deleteRoom(clinicA.scope, adminA, room.id, clientMeta)).id).toBe(room.id);

    const trail = await clinicA.scope.run((tx) =>
      tx
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, room.id)),
    );
    expect(trail.map((row) => row.action).sort()).toEqual([
      "ROOM_CREATED",
      "ROOM_DELETED",
      "ROOM_STATUS_UPDATED",
      "ROOM_UPDATED",
    ]);
  });

  it("refuses to delete a room a professional works in", async () => {
    const roomId = await clinicA.fixtures.room();
    const graph = await clinicA.fixtures.encounterGraph();

    await expect(
      deleteRoom(clinicA.scope, adminA, graph.roomId, clientMeta),
    ).rejects.toBeInstanceOf(AdminResourceInUseError);
    expect((await deleteRoom(clinicA.scope, adminA, roomId, clientMeta)).id).toBe(roomId);
  });

  it("answers 409 to the second of two racing creates of one name with different codes", async () => {
    const name = `Sala Corrida ${Date.now()}`;

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinicA.scope),
      // What another create holds while it checks the name: the catalog lock.
      hold: (tx) => lockClinicCatalog(tx, "rooms"),
      racers: [
        () => createRoom(clinicA.scope, adminA, { name, code: "RACE-A" }, clientMeta),
        () =>
          createRoom(
            clinicA.scope,
            adminA,
            { name: name.toUpperCase(), code: "RACE-B" },
            clientMeta,
          ),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({ namePt: name });
    expect(rejectionReason(second)).toBeInstanceOf(RoomAlreadyExistsError);
  });

  it("keeps the reception out of room management and audits the refusal", async () => {
    await expect(
      createRoom(clinicA.scope, secretaryA, { name: "Sala Proibida" }, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const denied = await clinicA.scope.run((tx) =>
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.actorId, secretaryA.userId), eq(auditLogs.action, "ACCESS_DENIED")),
        ),
    );
    expect(denied).toHaveLength(1);
  });
});
