import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import { buildValidCpf } from "@/test/cpf";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { searchPatients } from "./patient-search";
import { createPatient } from "./patient-service";

function secretaryOf(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

/** A run-unique suffix made of letters only, so a digit query never matches it by name. */
function letterSuffix(): string {
  return generateUuidV7()
    .replace(/-/g, "")
    .slice(-10)
    .replace(/[0-9]/g, (digit) => "ghijklmnop".charAt(Number(digit)));
}

describe("Patient search as reception types it (accents, case, partial CPF)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let secretaryOfA: AuthActor;
  let secretaryOfB: AuthActor;

  const suffix = letterSuffix();
  // Seeds starting with 2..6 keep every 5-digit CPF prefix out of the patient's phone below.
  const cpf = buildValidCpf(randomInt(200_000_000, 699_999_999));
  let patientId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    secretaryOfA = secretaryOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    secretaryOfB = secretaryOf(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));

    const created = await createPatient(clinicA.scope, secretaryOfA, {
      cpf,
      fullName: `Antônio ${suffix} Gonçalves`,
      socialName: `Tônia ${suffix}`,
      birthDate: "1958-04-02",
      biologicalSex: "MALE",
      motherName: "Mãe Teste",
      phone: "71990000000",
    });
    patientId = created.id;
  });

  afterAll(async () => {
    await databases.end();
  });

  async function idsFoundInA(q: string): Promise<readonly string[]> {
    const result = await searchPatients(clinicA.scope, secretaryOfA, { q, limit: 50 });
    return result.items.map((item) => item.id);
  }

  it("finds the same patient by «antonio», «ANTONIO» and «Antônio»", async () => {
    expect(await idsFoundInA(`antonio ${suffix}`)).toEqual([patientId]);
    expect(await idsFoundInA(`ANTONIO ${suffix.toUpperCase()}`)).toEqual([patientId]);
    expect(await idsFoundInA(`Antônio ${suffix}`)).toEqual([patientId]);
    expect(await idsFoundInA(`${suffix} goncalves`)).toEqual([patientId]);
  });

  it("finds the nome social without accents", async () => {
    expect(await idsFoundInA(`tonia ${suffix}`)).toEqual([patientId]);
  });

  it("finds the patient by a CPF prefix of at least 6 digits, formatted or not", async () => {
    expect(await idsFoundInA(cpf.slice(0, 6))).toContain(patientId);
    expect(await idsFoundInA(`${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 8)}`)).toContain(
      patientId,
    );
    expect(await idsFoundInA(cpf.slice(0, 10))).toEqual([patientId]);
  });

  it("does not search by a CPF prefix shorter than 6 digits", async () => {
    expect(await idsFoundInA(cpf.slice(0, 5))).not.toContain(patientId);
  });

  it("never returns clinic A's patient to clinic B, with or without accents (RLS)", async () => {
    for (const q of [`antonio ${suffix}`, `Antônio ${suffix}`, cpf.slice(0, 8)]) {
      const result = await searchPatients(clinicB.scope, secretaryOfB, { q });
      expect(result.items.map((item) => item.id)).not.toContain(patientId);
    }
    const nameInB = await searchPatients(clinicB.scope, secretaryOfB, { q: `antonio ${suffix}` });
    expect(nameInB.total).toBe(0);
  });
});
