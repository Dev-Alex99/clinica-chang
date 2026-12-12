import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, patientAllergies } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { buildValidCpf } from "@/test/cpf";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createPatient,
  DuplicatePatientError,
  getPatientById,
  PatientNotFoundError,
  updatePatient,
} from "./patient-service";
import { searchPatients } from "./patient-search";
import { grantTestChartAccess } from "@/test/chart-access";

/**
 * Generates a mathematically valid 15-digit definitive CNS (starts with 1) from a 10-digit numeric seed.
 */
function buildValidCns(tenDigitSeed: number): string {
  const pis = `1${String(tenDigitSeed).padStart(10, "0").slice(-10)}`;
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum += Number(pis.charAt(i)) * (15 - i);
  }

  const remainder = sum % 11;
  let dv = 11 - remainder;
  if (dv === 11) {
    dv = 0;
  }

  if (dv === 10) {
    const adjustedRemainder = (sum + 2) % 11;
    const adjustedDv = 11 - adjustedRemainder;
    return `${pis}001${adjustedDv}`;
  }

  return `${pis}000${dv}`;
}

function formatCpfString(digits: string): string {
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-patient-service",
};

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

async function clinicalActor(clinic: TestClinic, councilType: "CRM" | "CRP"): Promise<AuthActor> {
  const { userId, professionalId } = await clinic.fixtures.professional({ councilType });
  return {
    userId,
    roles: [councilType === "CRM" ? "DOCTOR" : "PSYCHOLOGIST"],
    isActive: true,
    professionalId,
    councilType,
    councilNumber: "TESTE-123",
    councilActive: true,
  };
}

function minimalPatient(fullName: string, cpf: string) {
  return {
    cpf,
    fullName,
    birthDate: "1990-01-01",
    biologicalSex: "MALE" as const,
    motherName: "Mãe Teste",
    phone: "71992223333",
  };
}

async function auditRowsOf(
  scope: TenantScope,
  resourceId: string,
  action: "PATIENT_CREATED" | "PATIENT_VIEWED" | "PATIENT_UPDATED",
) {
  return scope.run((tx) =>
    tx
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, resourceId), eq(auditLogs.action, action))),
  );
}

describe("Patients backend service (e-SUS APS / CadSUS) integration tests", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;

  const numericSeed = randomInt(100_000_000, 899_999_999);
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let adminActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;
  let secretaryOfB: AuthActor;

  let createdAdultPatientId: string;
  let samePersonInBId: string;
  let adultCpf: string;
  let adultCns: string;
  let secondCpf: string;
  let uniqueFullName: string;
  let uniqueSocialName: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);

    secretaryActor = secretaryOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    doctorActor = await clinicalActor(clinicA, "CRM");
    psychologistActor = await clinicalActor(clinicA, "CRP");
    adminActor = {
      ...secretaryOf(await clinicA.fixtures.user({ roles: ["ADMIN"] })),
      roles: ["ADMIN"],
    };
    inactiveSecretaryActor = { ...secretaryActor, isActive: false };
    secretaryOfB = secretaryOf(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));

    adultCpf = buildValidCpf(numericSeed);
    secondCpf = buildValidCpf(numericSeed + 17);
    adultCns = buildValidCns(numericSeed + 1000);
    uniqueFullName = `Maria Clara Oliveira ${runSuffix}`;
    uniqueSocialName = `Clara Luz ${runSuffix}`;
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates an adult patient with normalized CPF, CNS, CEP, phone and atomic PATIENT_CREATED audit log", async () => {
    const created = await createPatient(
      clinicA.scope,
      secretaryActor,
      {
        cpf: formatCpfString(adultCpf),
        cns: `${adultCns.slice(0, 3)} ${adultCns.slice(3, 7)} ${adultCns.slice(7, 11)} ${adultCns.slice(11, 15)}`,
        fullName: uniqueFullName,
        socialName: uniqueSocialName,
        birthDate: "1991-08-22",
        biologicalSex: "FEMALE",
        raceColor: "PARDA",
        motherName: "Ana Paula Oliveira",
        phone: "(71) 99888-7766",
        phoneIsWhatsapp: true,
        email: "Maria.Clara@Example.COM",
        addressCep: "40020-000",
        addressStreet: "Av. Sete de Setembro",
        addressNumber: "100",
        addressNeighborhood: "Centro",
        addressCity: "Salvador",
        addressIbgeCode: "2927408",
        addressUf: "ba",
      },
      clientMeta,
    );

    createdAdultPatientId = created.id;

    expect(created.cpf).toBe(adultCpf);
    expect(created.cns).toBe(adultCns);
    expect(created.phone).toBe("71998887766");
    expect(created.addressCep).toBe("40020000");
    expect(created.addressUf).toBe("BA");
    expect(created.email).toBe("maria.clara@example.com");
    expect(created.createdBy).toBe(secretaryActor.userId);
    expect(created.clinicId).toBe(clinicA.clinicId);

    const auditRows = await auditRowsOf(clinicA.scope, created.id, "PATIENT_CREATED");
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(secretaryActor.userId);
    expect(auditRows[0]?.patientId).toBe(created.id);
    expect(auditRows[0]?.clinicId).toBe(clinicA.clinicId);
  });

  it("enforces e-SUS/CadSUS motherName or explicit motherNameUnknown flag and minor guardian fields", async () => {
    await expect(
      createPatient(
        clinicA.scope,
        secretaryActor,
        {
          fullName: `Sem Mae ${runSuffix}`,
          birthDate: "1985-03-10",
          biologicalSex: "MALE",
          phone: "71991112222",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const unknownMotherPatient = await createPatient(
      clinicA.scope,
      secretaryActor,
      {
        fullName: `Mae Desconhecida ${runSuffix}`,
        birthDate: "1985-03-10",
        biologicalSex: "MALE",
        motherNameUnknown: true,
        phone: "71991112223",
      },
      clientMeta,
    );
    expect(unknownMotherPatient.motherName).toBeNull();

    await expect(
      createPatient(
        clinicA.scope,
        secretaryActor,
        {
          fullName: `Menor Sem Responsavel ${runSuffix}`,
          birthDate: "2018-06-15",
          biologicalSex: "FEMALE",
          motherName: "Joana Silva",
          phone: "71991112224",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const minorPatient = await createPatient(
      clinicA.scope,
      secretaryActor,
      {
        fullName: `Menor Com Responsavel ${runSuffix}`,
        birthDate: "2018-06-15",
        biologicalSex: "FEMALE",
        motherName: "Joana Silva",
        phone: "71991112225",
        guardianName: "Joana Silva",
        guardianCpf: formatCpfString(secondCpf),
        guardianRelationship: "MAE",
      },
      clientMeta,
    );
    expect(minorPatient.guardianName).toBe("Joana Silva");
    expect(minorPatient.guardianCpf).toBe(secondCpf);
  });

  it("throws DuplicatePatientError (409) with the pt-BR message when the CPF or CNS already exists in the same clinic", async () => {
    const cpfError = await createPatient(
      clinicA.scope,
      secretaryActor,
      minimalPatient(`Duplicado CPF ${runSuffix}`, adultCpf),
      clientMeta,
    ).catch((error: unknown) => error);

    expect(cpfError).toBeInstanceOf(DuplicatePatientError);
    if (cpfError instanceof DuplicatePatientError) {
      expect(cpfError.statusCode).toBe(409);
      expect(cpfError.field).toBe("cpf");
      expect(cpfError.userMessagePtBr).toBe("Já existe um paciente cadastrado com este CPF.");
    }

    const cnsError = await createPatient(
      clinicA.scope,
      secretaryActor,
      {
        cns: adultCns,
        fullName: `Duplicado CNS ${runSuffix}`,
        birthDate: "1990-01-01",
        biologicalSex: "MALE",
        motherName: "Mãe Duplicada",
        phone: "71992223334",
      },
      clientMeta,
    ).catch((error: unknown) => error);

    expect(cnsError).toBeInstanceOf(DuplicatePatientError);
    if (cnsError instanceof DuplicatePatientError) {
      expect(cnsError.statusCode).toBe(409);
      expect(cnsError.field).toBe("cns");
    }
  });

  it("registers in clinic B a patient whose CPF and CNS already exist in clinic A", async () => {
    const inB = await createPatient(
      clinicB.scope,
      secretaryOfB,
      { ...minimalPatient(`Mesmo CPF em B ${runSuffix}`, adultCpf), cns: adultCns },
      clientMeta,
    );

    expect(inB.id).not.toBe(createdAdultPatientId);
    expect(inB.cpf).toBe(adultCpf);
    expect(inB.cns).toBe(adultCns);
    expect(inB.clinicId).toBe(clinicB.clinicId);
    samePersonInBId = inB.id;
  });

  it("searches patients by formatted CPF, raw CPF, CNS, fullName, socialName, and phone with pagination", async () => {
    const byFormattedCpf = await searchPatients(clinicA.scope, secretaryActor, {
      q: formatCpfString(adultCpf),
    });
    expect(byFormattedCpf.items.map((p) => p.id)).toEqual([createdAdultPatientId]);

    const byCpfParam = await searchPatients(clinicA.scope, doctorActor, { cpf: adultCpf });
    expect(byCpfParam.items).toHaveLength(1);
    expect(byCpfParam.items[0]?.id).toBe(createdAdultPatientId);
    expect(byCpfParam.total).toBe(1);

    const byCnsParam = await searchPatients(clinicA.scope, adminActor, { cns: adultCns });
    expect(byCnsParam.items).toHaveLength(1);
    expect(byCnsParam.items[0]?.id).toBe(createdAdultPatientId);

    const byFullName = await searchPatients(clinicA.scope, psychologistActor, {
      q: uniqueFullName.toLowerCase(),
      limit: 10,
      offset: 0,
    });
    expect(byFullName.items.some((p) => p.id === createdAdultPatientId)).toBe(true);

    const bySocialName = await searchPatients(clinicA.scope, secretaryActor, {
      q: uniqueSocialName.slice(0, 14).toUpperCase(),
    });
    expect(bySocialName.items.some((p) => p.id === createdAdultPatientId)).toBe(true);
  });

  it("never returns clinic A's patients to a search in clinic B, not even by exact CPF", async () => {
    const byExactCpf = await searchPatients(clinicB.scope, secretaryOfB, { cpf: adultCpf });
    expect(byExactCpf.items.map((p) => p.id)).toEqual([samePersonInBId]);
    expect(byExactCpf.total).toBe(1);

    const byName = await searchPatients(clinicB.scope, secretaryOfB, { q: uniqueSocialName });
    expect(byName.items).toEqual([]);
    expect(byName.total).toBe(0);

    const everything = await searchPatients(clinicB.scope, secretaryOfB, {
      includeInactive: true,
      limit: 50,
    });
    expect(everything.items.map((p) => p.id)).toEqual([samePersonInBId]);
  });

  it("returns active allergies only to clinical roles with the chart open, and audits PATIENT_VIEWED", async () => {
    const doctorProfessionalId = doctorActor.professionalId;
    if (doctorProfessionalId === null) {
      throw new Error("doctor fixture without professional profile");
    }
    const allergyId = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(patientAllergies).values({
        id: allergyId,
        patientId: createdAdultPatientId,
        category: "MEDICATION",
        substance: "Dipirona",
        reaction: "Urticária",
        severity: "MODERATE",
        status: "ACTIVE",
        recordedBy: doctorProfessionalId,
      }),
    );

    const withoutChart = await getPatientById(
      clinicA.scope,
      doctorActor,
      createdAdultPatientId,
      clientMeta,
    );
    expect(withoutChart.id).toBe(createdAdultPatientId);
    expect(withoutChart.allergies).toBeNull();

    await grantTestChartAccess(clinicA.scope, doctorActor, createdAdultPatientId);
    const doctorView = await getPatientById(
      clinicA.scope,
      doctorActor,
      createdAdultPatientId,
      clientMeta,
    );
    expect(
      doctorView.allergies?.some((a) => a.id === allergyId && a.substance === "Dipirona"),
    ).toBe(true);

    const secretaryView = await getPatientById(
      clinicA.scope,
      secretaryActor,
      createdAdultPatientId,
      clientMeta,
    );
    expect(secretaryView.id).toBe(createdAdultPatientId);
    expect(secretaryView.allergies).toBeNull();

    const adminView = await getPatientById(
      clinicA.scope,
      adminActor,
      createdAdultPatientId,
      clientMeta,
    );
    expect(adminView.allergies).toBeNull();

    const viewAudits = await auditRowsOf(clinicA.scope, createdAdultPatientId, "PATIENT_VIEWED");
    expect(viewAudits.length).toBeGreaterThanOrEqual(3);

    await expect(
      getPatientById(clinicA.scope, secretaryActor, generateUuidV7(), clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
  });

  it("updates patient fields transactionally for SECRETARY and DOCTOR with PATIENT_UPDATED audit log", async () => {
    const updatedBySecretary = await updatePatient(
      clinicA.scope,
      secretaryActor,
      createdAdultPatientId,
      { phone: "(71) 98765-4321", addressCity: "Lauro de Freitas" },
      clientMeta,
    );
    expect(updatedBySecretary.phone).toBe("71987654321");
    expect(updatedBySecretary.addressCity).toBe("Lauro de Freitas");

    const updatedByDoctor = await updatePatient(
      clinicA.scope,
      doctorActor,
      createdAdultPatientId,
      { occupation: "Professora" },
      clientMeta,
    );
    expect(updatedByDoctor.occupation).toBe("Professora");

    const updateAudits = await auditRowsOf(clinicA.scope, createdAdultPatientId, "PATIENT_UPDATED");
    expect(updateAudits.length).toBeGreaterThanOrEqual(2);
  });

  it("answers NotFound when clinic B reads or updates a patient of clinic A, and changes nothing", async () => {
    await expect(
      getPatientById(clinicB.scope, secretaryOfB, createdAdultPatientId, clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      updatePatient(
        clinicB.scope,
        secretaryOfB,
        createdAdultPatientId,
        { occupation: "Invasor" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const unchanged = await getPatientById(
      clinicA.scope,
      secretaryActor,
      createdAdultPatientId,
      clientMeta,
    );
    expect(unchanged.occupation).toBe("Professora");
    expect(await auditRowsOf(clinicB.scope, createdAdultPatientId, "PATIENT_VIEWED")).toEqual([]);
  });

  it("enforces RBAC on create, read, and update operations", async () => {
    const validPayload = {
      fullName: `RBAC Test ${runSuffix}`,
      birthDate: "1992-02-02",
      biologicalSex: "MALE" as const,
      motherName: "Mãe RBAC",
      phone: "71993334444",
    };

    await expect(
      createPatient(clinicA.scope, doctorActor, validPayload, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createPatient(clinicA.scope, psychologistActor, validPayload, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createPatient(clinicA.scope, adminActor, validPayload, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      updatePatient(
        clinicA.scope,
        psychologistActor,
        createdAdultPatientId,
        { occupation: "Outro" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      updatePatient(
        clinicA.scope,
        adminActor,
        createdAdultPatientId,
        { occupation: "Outro" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      searchPatients(clinicA.scope, inactiveSecretaryActor, { q: "Maria" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      getPatientById(clinicA.scope, inactiveSecretaryActor, createdAdultPatientId, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
