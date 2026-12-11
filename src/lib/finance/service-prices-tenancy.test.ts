import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { FinanceConflictError, FinanceNotFoundError } from "./finance-schemas";
import { createOrUpdateServicePrice, listServicePrices } from "./finance-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-service-prices-tenancy",
};

function adminOf(userId: string): AuthActor {
  return {
    userId,
    roles: ["ADMIN"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("each clinic keeps its own price table (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminB: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = adminOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }));
    adminB = adminOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lets two clinics price a service with the same name, but not twice in one clinic", async () => {
    const price = { name: "Consulta particular", amountCents: 25000 };
    const inA = await createOrUpdateServicePrice(clinicA.scope, adminA, price, clientMeta);
    const inB = await createOrUpdateServicePrice(
      clinicB.scope,
      adminB,
      { ...price, amountCents: 30000 },
      clientMeta,
    );

    expect((await listServicePrices(clinicA.scope, adminA)).map((row) => row.id)).toEqual([inA.id]);
    expect((await listServicePrices(clinicB.scope, adminB)).map((row) => row.id)).toEqual([inB.id]);
    await expect(
      createOrUpdateServicePrice(clinicA.scope, adminA, price, clientMeta),
    ).rejects.toBeInstanceOf(FinanceConflictError);
  });

  it("does not let one clinic edit another clinic's price", async () => {
    const ofB = await createOrUpdateServicePrice(
      clinicB.scope,
      adminB,
      { name: "Retorno", amountCents: 10000 },
      clientMeta,
    );

    await expect(
      createOrUpdateServicePrice(
        clinicA.scope,
        adminA,
        { id: ofB.id, name: "Retorno", amountCents: 1 },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    expect(
      (await listServicePrices(clinicB.scope, adminB)).find((row) => row.id === ofB.id)
        ?.amountCents,
    ).toBe(10000);
  });
});
