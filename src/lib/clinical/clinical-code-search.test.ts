import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ciap2Codes, cid10Codes } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { searchClinicalCodes } from "./clinical-code-search";
import { createClinicalRecord, signClinicalRecord } from "./clinical-service";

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

  it("finds a CID-10 code typed without accents and with another inflection", async () => {
    const result = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "infeccao urinaria" });

    expect(result.items.slice(0, 3).map((item) => item.code)).toContain("N39.0");
  });

  it("puts the exact code first whether typed with or without the dot", async () => {
    const withoutDot = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "N390" });
    const withDot = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "n39.0" });

    expect(withoutDot.items[0]?.code).toBe("N39.0");
    expect(withDot.items[0]?.code).toBe("N39.0");
    expect(withoutDot.items[0]?.descriptionPt).toBe("Infecção do trato urinário de localização não especificada");
  });

  it("returns the sex a code is restricted to", async () => {
    const result = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "N40" });

    expect(result.items[0]).toMatchObject({ code: "N40", sexRestriction: "MALE" });
  });

  it("never blocks the signature of a code restricted to the patient's other sex (the SOAP only warns)", async () => {
    const graph = await clinic.fixtures.encounterGraph(); // fixture patients are FEMALE
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const record = await createClinicalRecord(clinic.scope, doctorActor(graph), {
      encounterId,
      subjective: "Sintomas urinários.",
      primaryCid10Code: "N40",
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    });

    const signed = await signClinicalRecord(clinic.scope, doctorActor(graph), record.id);

    expect(signed).toMatchObject({ status: "SIGNED", primaryCid10Code: "N40" });
  });

  it("ranks first the codes the professional used most in the last 12 months", async () => {
    const graph = await clinic.fixtures.encounterGraph();
    const frequentUser = doctorActor(graph);
    for (const code of ["G44.8", "G44.8", "G44.3"]) {
      const encounterId = await clinic.fixtures.encounter({
        patientId: graph.patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        roomId: graph.roomId,
      });
      await createClinicalRecord(clinic.scope, frequentUser, {
        encounterId,
        subjective: "Cefaleia recorrente.",
        primaryCid10Code: code,
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      });
    }

    const own = await searchClinicalCodes(clinic.scope, frequentUser, { system: "CID10", q: "cefaleia" });
    const colleague = await searchClinicalCodes(clinic.scope, doctor, { system: "CID10", q: "cefaleia" });

    expect(own.items.slice(0, 2).map((item) => item.code)).toEqual(["G44.8", "G44.3"]);
    const emptyQuery = await searchClinicalCodes(clinic.scope, frequentUser, { system: "CID10", q: "" });
    expect(emptyQuery.items.slice(0, 2).map((item) => item.code)).toEqual(["G44.8", "G44.3"]);
    expect(colleague.items[0]?.code).not.toBe("G44.8");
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
