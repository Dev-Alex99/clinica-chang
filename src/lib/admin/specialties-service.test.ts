import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, specialties } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { lockClinicCatalog } from "@/db/row-locks";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  AdminResourceInUseError,
  SpecialtyAlreadyExistsError,
  SpecialtyNotFoundError,
} from "./clinic-catalog-errors";
import { createSpecialty, deleteSpecialty, updateSpecialty } from "./specialties-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-specialties-service",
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

describe("specialties belong to one clinic (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminB: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    adminB = actorOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lets two clinics each have GENERAL_MEDICINE, but not twice in the same clinic", async () => {
    const input = { name: "Clínica Geral", code: "GENERAL_MEDICINE", defaultDurationMinutes: 30 };
    const inA = await createSpecialty(clinicA.scope, adminA, input, clientMeta);
    const inB = await createSpecialty(clinicB.scope, adminB, input, clientMeta);

    expect([inA.code, inB.code]).toEqual(["GENERAL_MEDICINE", "GENERAL_MEDICINE"]);
    expect(inA.payloadSchemaKey).toBe("general_medicine_v1");
    await expect(
      createSpecialty(clinicA.scope, adminA, { ...input, name: "Clínica Médica" }, clientMeta),
    ).rejects.toBeInstanceOf(SpecialtyAlreadyExistsError);
  });

  it("answers 409 to the second of two racing creates of one name with different codes", async () => {
    const name = `Especialidade Corrida ${Date.now()}`;

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinicA.scope),
      hold: (tx) => lockClinicCatalog(tx, "specialties"),
      racers: [
        () =>
          createSpecialty(
            clinicA.scope,
            adminA,
            { name, code: "RACE_A", defaultDurationMinutes: 30 },
            clientMeta,
          ),
        () =>
          createSpecialty(
            clinicA.scope,
            adminA,
            { name, code: "RACE_B", defaultDurationMinutes: 30 },
            clientMeta,
          ),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({ namePt: name });
    expect(rejectionReason(second)).toBeInstanceOf(SpecialtyAlreadyExistsError);
  });

  it("answers NotFound for a specialty of another clinic and leaves it untouched", async () => {
    const ofB = await createSpecialty(
      clinicB.scope,
      adminB,
      { name: `Cardiologia ${Date.now()}` },
      clientMeta,
    );

    await expect(
      updateSpecialty(clinicA.scope, adminA, ofB.id, { isActive: false }, clientMeta),
    ).rejects.toBeInstanceOf(SpecialtyNotFoundError);
    await expect(deleteSpecialty(clinicA.scope, adminA, ofB.id, clientMeta)).rejects.toBeInstanceOf(
      SpecialtyNotFoundError,
    );

    const [row] = await clinicB.scope.run((tx) =>
      tx.select().from(specialties).where(eq(specialties.id, ofB.id)),
    );
    expect(row?.isActive).toBe(true);
  });

  it("edits and deletes its own unused specialty with an audit trail in the clinic", async () => {
    const created = await createSpecialty(
      clinicA.scope,
      adminA,
      { name: `Dermatologia ${Date.now()}` },
      clientMeta,
    );

    const updated = await updateSpecialty(
      clinicA.scope,
      adminA,
      created.id,
      { defaultDurationMinutes: 45, isActive: false },
      clientMeta,
    );
    expect(updated).toMatchObject({ defaultDurationMin: 45, isActive: false });
    expect((await deleteSpecialty(clinicA.scope, adminA, created.id, clientMeta)).id).toBe(
      created.id,
    );

    const trail = await clinicA.scope.run((tx) =>
      tx
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, created.id)),
    );
    expect(trail.map((row) => row.action).sort()).toEqual([
      "SPECIALTY_CREATED",
      "SPECIALTY_DELETED",
      "SPECIALTY_UPDATED",
    ]);
  });

  it("sets and clears the return interval the one-click close proposes", async () => {
    const created = await createSpecialty(
      clinicA.scope,
      adminA,
      { name: `Cardiologia ${Date.now()}`, defaultFollowUpDays: 60 },
      clientMeta,
    );
    expect(created.defaultFollowUpDays).toBe(60);

    const cleared = await updateSpecialty(
      clinicA.scope,
      adminA,
      created.id,
      { defaultFollowUpDays: null },
      clientMeta,
    );
    expect(cleared.defaultFollowUpDays).toBeNull();

    await expect(
      updateSpecialty(clinicA.scope, adminA, created.id, { defaultFollowUpDays: 0 }, clientMeta),
    ).rejects.toThrow();
  });

  it("refuses to delete a specialty a professional practises", async () => {
    const graph = await clinicA.fixtures.encounterGraph();

    await expect(
      deleteSpecialty(clinicA.scope, adminA, graph.specialtyId, clientMeta),
    ).rejects.toBeInstanceOf(AdminResourceInUseError);
  });

  it("keeps non-admins out", async () => {
    const doctor = actorOf(await clinicA.fixtures.user({ roles: ["DOCTOR"] }), "DOCTOR");

    await expect(
      createSpecialty(clinicA.scope, doctor, { name: "Proibida" }, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
