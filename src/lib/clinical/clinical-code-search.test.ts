import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ciap2Codes, cid10Codes } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { searchClinicalCodes } from "./clinical-code-search";

describe("CID-10 and CIAP-2 catalog search", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let doctor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    // Global catalogs, shared by every clinic.
    await databases.owner
      .insert(cid10Codes)
      .values([
        { code: "I10", descriptionPt: "Hipertensão essencial (primária)", category: "I10" },
        { code: "J30.4", descriptionPt: "Rinite alérgica não especificada", category: "J30" },
      ])
      .onConflictDoNothing({ target: cid10Codes.code });
    await databases.owner
      .insert(ciap2Codes)
      .values([{ code: "R97", descriptionPt: "Rinite alérgica", chapter: "R", component: 7 }])
      .onConflictDoNothing({ target: ciap2Codes.code });
    clinic = await createTestClinic(databases);
    doctor = doctorActor(await clinic.fixtures.professional());
  });

  afterAll(async () => {
    await databases.end();
  });

  it("finds CID-10 and CIAP-2 codes by code and by Portuguese description", async () => {
    const cidByCode = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "J30" });
    expect(cidByCode.system).toBe("CID10");
    expect(cidByCode.items.some((item) => item.code === "J30.4")).toBe(true);

    const cidByDesc = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "Hipertensão" });
    expect(cidByDesc.items.some((item) => item.code === "I10")).toBe(true);

    const ciapByCode = await searchClinicalCodes(clinic.scope, doctor, { system: "CIAP2", q: "R97" });
    expect(ciapByCode.system).toBe("CIAP2");
    expect(ciapByCode.items.some((item) => item.code === "R97")).toBe(true);

    const ciapByDesc = await searchClinicalCodes(clinic.scope, doctor, { system: "CIAP2", q: "Rinite" });
    expect(ciapByDesc.items.some((item) => item.code === "R97")).toBe(true);
  });

  it("serves the same catalogs to every clinic", async () => {
    const other = await createTestClinic(databases);
    const otherDoctor = doctorActor(await other.fixtures.professional());

    const result = await searchClinicalCodes(other.scope, otherDoctor, { system: "CID10", q: "I10" });

    expect(result.items.some((item) => item.code === "I10")).toBe(true);
  });

  it("denies reception and administration with 403", async () => {
    const secretary = secretaryActor(await clinic.fixtures.user());
    const admin: AuthActor = { ...secretary, roles: ["ADMIN"], activeRole: "ADMIN" };

    for (const denied of [secretary, admin]) {
      await expect(
        searchClinicalCodes(clinic.scope, denied, { system: "CID10", q: "I10" }),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });
});
