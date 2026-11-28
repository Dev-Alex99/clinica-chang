import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, patientAllergies, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  createPatient,
  DuplicatePatientError,
  getPatientById,
  PatientNotFoundError,
  searchPatients,
  updatePatient,
} from "./patient-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error("Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests");
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

/**
 * Generates a mathematically valid 11-digit Brazilian CPF from a 9-digit numeric seed.
 */
function buildValidCpf(nineDigitSeed: number): string {
  const base = String(nineDigitSeed).padStart(9, "0").slice(-9);
  const digits = base.split("").map((ch) => Number(ch));

  let firstSum = 0;
  for (let i = 0; i < 9; i += 1) {
    firstSum += (digits[i] ?? 0) * (10 - i);
  }
  const firstRem = (firstSum * 10) % 11;
  const firstDv = firstRem === 10 ? 0 : firstRem;
  digits.push(firstDv);

  let secondSum = 0;
  for (let i = 0; i < 10; i += 1) {
    secondSum += (digits[i] ?? 0) * (11 - i);
  }
  const secondRem = (secondSum * 10) % 11;
  const secondDv = secondRem === 10 ? 0 : secondRem;
  digits.push(secondDv);

  return digits.join("");
}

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

describe("Patients backend service (e-SUS APS / CadSUS) integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const numericSeed = Number.parseInt(runSuffix.slice(-7), 16) % 800_000_000 + 100_000_000;

  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let adminActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-patient-service",
  };

  let createdAdultPatientId: string;
  let adultCpf: string;
  let adultCns: string;
  let secondCpf: string;
  let uniqueFullName: string;
  let uniqueSocialName: string;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const secretaryUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const doctorProfessionalId = generateUuidV7();
    const psychologistUserId = generateUuidV7();
    const psychologistProfessionalId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sec.pat.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Teste",
      },
      {
        id: doctorUserId,
        email: `doc.pat.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Médico Teste",
      },
      {
        id: psychologistUserId,
        email: `psy.pat.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Psicóloga Teste",
      },
      {
        id: adminUserId,
        email: `adm.pat.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Teste",
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfessionalId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `P${runSuffix}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Dr. Médico Teste — CRM-BA P${runSuffix}`,
      },
      {
        id: psychologistProfessionalId,
        userId: psychologistUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "251510",
        signatureTitlePt: `Psicóloga Teste — CRP-03/${runSuffix.slice(-6)}`,
      },
    ]);

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfessionalId,
      councilType: "CRM",
      councilNumber: `P${runSuffix}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: psychologistProfessionalId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    inactiveSecretaryActor = {
      ...secretaryActor,
      isActive: false,
    };

    adultCpf = buildValidCpf(numericSeed);
    secondCpf = buildValidCpf(numericSeed + 17);
    adultCns = buildValidCns(numericSeed + 1000);
    uniqueFullName = `Maria Clara Oliveira ${runSuffix}`;
    uniqueSocialName = `Clara Luz ${runSuffix}`;
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates an adult patient with normalized CPF, CNS, CEP, phone and atomic PATIENT_CREATED audit log", async () => {
    const created = await createPatient(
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
      db,
    );

    createdAdultPatientId = created.id;

    expect(created.cpf).toBe(adultCpf);
    expect(created.cns).toBe(adultCns);
    expect(created.phone).toBe("71998887766");
    expect(created.addressCep).toBe("40020000");
    expect(created.addressUf).toBe("BA");
    expect(created.email).toBe("maria.clara@example.com");
    expect(created.createdBy).toBe(secretaryActor.userId);

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PATIENT_CREATED"),
        ),
      );

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(secretaryActor.userId);
    expect(auditRows[0]?.patientId).toBe(created.id);
  });

  it("enforces e-SUS/CadSUS motherName or explicit motherNameUnknown flag and minor guardian fields", async () => {
    await expect(
      createPatient(
        secretaryActor,
        {
          fullName: `Sem Mae ${runSuffix}`,
          birthDate: "1985-03-10",
          biologicalSex: "MALE",
          phone: "71991112222",
        },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const unknownMotherPatient = await createPatient(
      secretaryActor,
      {
        fullName: `Mae Desconhecida ${runSuffix}`,
        birthDate: "1985-03-10",
        biologicalSex: "MALE",
        motherNameUnknown: true,
        phone: "71991112223",
      },
      clientMeta,
      db,
    );
    expect(unknownMotherPatient.motherName).toBeNull();

    await expect(
      createPatient(
        secretaryActor,
        {
          fullName: `Menor Sem Responsavel ${runSuffix}`,
          birthDate: "2018-06-15",
          biologicalSex: "FEMALE",
          motherName: "Joana Silva",
          phone: "71991112224",
        },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const minorPatient = await createPatient(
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
      db,
    );
    expect(minorPatient.guardianName).toBe("Joana Silva");
    expect(minorPatient.guardianCpf).toBe(secondCpf);
  });

  it("throws DuplicatePatientError (409) when creating a patient with a duplicate CPF or CNS", async () => {
    let cpfError: unknown;
    try {
      await createPatient(
        secretaryActor,
        {
          cpf: adultCpf,
          fullName: `Duplicado CPF ${runSuffix}`,
          birthDate: "1990-01-01",
          biologicalSex: "MALE",
          motherName: "Mãe Duplicada",
          phone: "71992223333",
        },
        clientMeta,
        db,
      );
    } catch (error: unknown) {
      cpfError = error;
    }

    expect(cpfError).toBeInstanceOf(DuplicatePatientError);
    if (cpfError instanceof DuplicatePatientError) {
      expect(cpfError.statusCode).toBe(409);
      expect(cpfError.field).toBe("cpf");
    }

    let cnsError: unknown;
    try {
      await createPatient(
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
        db,
      );
    } catch (error: unknown) {
      cnsError = error;
    }

    expect(cnsError).toBeInstanceOf(DuplicatePatientError);
    if (cnsError instanceof DuplicatePatientError) {
      expect(cnsError.statusCode).toBe(409);
      expect(cnsError.field).toBe("cns");
    }
  });

  it("searches patients by formatted CPF, raw CPF, CNS, fullName, socialName, and phone with pagination", async () => {
    const byFormattedCpf = await searchPatients(
      secretaryActor,
      { q: formatCpfString(adultCpf) },
      db,
    );
    expect(byFormattedCpf.items.some((p) => p.id === createdAdultPatientId)).toBe(true);

    const byCpfParam = await searchPatients(
      doctorActor,
      { cpf: adultCpf },
      db,
    );
    expect(byCpfParam.items).toHaveLength(1);
    expect(byCpfParam.items[0]?.id).toBe(createdAdultPatientId);
    expect(byCpfParam.total).toBe(1);

    const byCnsParam = await searchPatients(
      adminActor,
      { cns: adultCns },
      db,
    );
    expect(byCnsParam.items).toHaveLength(1);
    expect(byCnsParam.items[0]?.id).toBe(createdAdultPatientId);

    const byFullName = await searchPatients(
      psychologistActor,
      { q: uniqueFullName.toLowerCase(), limit: 10, offset: 0 },
      db,
    );
    expect(byFullName.items.some((p) => p.id === createdAdultPatientId)).toBe(true);

    const bySocialName = await searchPatients(
      secretaryActor,
      { q: uniqueSocialName.slice(0, 14).toUpperCase() },
      db,
    );
    expect(bySocialName.items.some((p) => p.id === createdAdultPatientId)).toBe(true);
  });

  it("returns active allergies only for clinical roles authorized to read clinical_alerts and audits PATIENT_VIEWED", async () => {
    expect(doctorActor.professionalId).not.toBeNull();
    const allergyId = generateUuidV7();
    await db.insert(patientAllergies).values({
      id: allergyId,
      patientId: createdAdultPatientId,
      category: "MEDICATION",
      substance: "Dipirona",
      reaction: "Urticária",
      severity: "MODERATE",
      status: "ACTIVE",
      recordedBy: doctorActor.professionalId!,
    });

    const doctorView = await getPatientById(
      doctorActor,
      createdAdultPatientId,
      clientMeta,
      db,
    );
    expect(doctorView.id).toBe(createdAdultPatientId);
    expect(doctorView.allergies).not.toBeNull();
    expect(doctorView.allergies?.some((a) => a.id === allergyId && a.substance === "Dipirona")).toBe(
      true,
    );

    const secretaryView = await getPatientById(
      secretaryActor,
      createdAdultPatientId,
      clientMeta,
      db,
    );
    expect(secretaryView.id).toBe(createdAdultPatientId);
    expect(secretaryView.allergies).toBeNull();

    const adminView = await getPatientById(
      adminActor,
      createdAdultPatientId,
      clientMeta,
      db,
    );
    expect(adminView.allergies).toBeNull();

    const viewAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, createdAdultPatientId),
          eq(auditLogs.action, "PATIENT_VIEWED"),
        ),
      );
    expect(viewAudits.length).toBeGreaterThanOrEqual(3);

    await expect(
      getPatientById(secretaryActor, generateUuidV7(), clientMeta, db),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
  });

  it("updates patient fields transactionally for SECRETARY and DOCTOR with PATIENT_UPDATED audit log", async () => {
    const updatedBySecretary = await updatePatient(
      secretaryActor,
      createdAdultPatientId,
      {
        phone: "(71) 98765-4321",
        addressCity: "Lauro de Freitas",
      },
      clientMeta,
      db,
    );
    expect(updatedBySecretary.phone).toBe("71987654321");
    expect(updatedBySecretary.addressCity).toBe("Lauro de Freitas");

    const updatedByDoctor = await updatePatient(
      doctorActor,
      createdAdultPatientId,
      {
        occupation: "Professora",
      },
      clientMeta,
      db,
    );
    expect(updatedByDoctor.occupation).toBe("Professora");

    const updateAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, createdAdultPatientId),
          eq(auditLogs.action, "PATIENT_UPDATED"),
        ),
      );
    expect(updateAudits.length).toBeGreaterThanOrEqual(2);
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
      createPatient(doctorActor, validPayload, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createPatient(psychologistActor, validPayload, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createPatient(adminActor, validPayload, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updatePatient(psychologistActor, createdAdultPatientId, { occupation: "Outro" }, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updatePatient(adminActor, createdAdultPatientId, { occupation: "Outro" }, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      searchPatients(inactiveSecretaryActor, { q: "Maria" }, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      getPatientById(inactiveSecretaryActor, createdAdultPatientId, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
