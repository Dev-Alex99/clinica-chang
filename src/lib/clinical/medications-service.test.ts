import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createPatientMedication,
  listPatientMedications,
  MedicationNotFoundError,
  updatePatientMedication,
} from "./medications-service";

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
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

describe("Patient active medications service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let patientId: string;
  let firstMedicationId: string;
  let secondMedicationId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-medications-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const psychUserId = generateUuidV7();
    const psychProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc.med.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Carlos Chang Medicamentos",
      },
      {
        id: psychUserId,
        email: `psy.med.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Helena Psicóloga Medicamentos",
      },
      {
        id: secretaryUserId,
        email: `sec.med.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Medicamentos Teste",
      },
      {
        id: adminUserId,
        email: `adm.med.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Medicamentos Teste",
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `D${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Dr. Carlos Chang Medicamentos — CRM-BA D${runSuffix.slice(-6)}`,
      },
      {
        id: psychProfId,
        userId: psychUserId,
        councilType: "CRP",
        councilNumber: `C${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "251510",
        signatureTitlePt: `Dra. Helena Psicóloga Medicamentos — CRP-03 C${runSuffix.slice(-6)}`,
      },
    ]);

    patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Medicamentos ${runSuffix}`,
      birthDate: "1978-11-03",
      biologicalSex: "FEMALE",
      motherName: "Clara Teste",
      phone: "71999991111",
      createdBy: secretaryUserId,
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `D${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: psychProfId,
      councilType: "CRP",
      councilNumber: `C${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates and lists medications with atomic audit logs", async () => {
    const first = await createPatientMedication(
      doctorActor,
      patientId,
      {
        medicationName: "Losartana Potássica",
        dosage: "50 mg",
        frequency: "1x ao dia",
        route: "Oral",
        isContinuous: true,
        startedAt: "2024-03-15",
        notes: "Tomar pela manhã.",
      },
      clientMeta,
      db,
    );
    firstMedicationId = first.id;

    expect(first.patientId).toBe(patientId);
    expect(first.medicationName).toBe("Losartana Potássica");
    expect(first.dosage).toBe("50 mg");
    expect(first.frequency).toBe("1x ao dia");
    expect(first.route).toBe("Oral");
    expect(first.isContinuous).toBe(true);
    expect(first.isActive).toBe(true);
    expect(first.startedAt).toBe("2024-03-15");
    expect(first.stoppedAt).toBeNull();
    expect(first.recordedByProfessional.fullName).toBe("Dr. Carlos Chang Medicamentos");

    const second = await createPatientMedication(
      doctorActor,
      patientId,
      {
        medicationName: "Metformina XR",
        dosage: "500 mg",
        frequency: "2x ao dia",
        route: "Oral",
        isContinuous: true,
      },
      clientMeta,
      db,
    );
    secondMedicationId = second.id;

    const listedByDoctor = await listPatientMedications(doctorActor, patientId, clientMeta, db);
    expect(listedByDoctor).toHaveLength(2);

    const listedByPsychologist = await listPatientMedications(
      psychologistActor,
      patientId,
      clientMeta,
      db,
    );
    expect(listedByPsychologist).toHaveLength(2);

    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, first.id),
          eq(auditLogs.action, "PATIENT_MEDICATION_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.patientId).toBe(patientId);
    expect(createdAudits[0]?.resourceType).toBe("patient_medication");

    const viewedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "PATIENT_MEDICATIONS_VIEWED"),
        ),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(2);
  });

  it("stops and reactivates medications, ordering active first then stopped", async () => {
    const stopped = await updatePatientMedication(
      doctorActor,
      patientId,
      {
        medicationId: firstMedicationId,
        isActive: false,
        notes: "Substituída por anlodipino.",
      },
      clientMeta,
      db,
    );

    expect(stopped.id).toBe(firstMedicationId);
    expect(stopped.isActive).toBe(false);
    expect(stopped.stoppedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stopped.notes).toBe("Substituída por anlodipino.");

    const ordered = await listPatientMedications(doctorActor, patientId, clientMeta, db);
    expect(ordered).toHaveLength(2);
    expect(ordered[0]?.id).toBe(secondMedicationId);
    expect(ordered[0]?.isActive).toBe(true);
    expect(ordered[1]?.id).toBe(firstMedicationId);
    expect(ordered[1]?.isActive).toBe(false);

    const reactivated = await updatePatientMedication(
      doctorActor,
      patientId,
      {
        medicationId: firstMedicationId,
        isActive: true,
        dosage: "100 mg",
        frequency: "1x ao dia",
      },
      clientMeta,
      db,
    );

    expect(reactivated.isActive).toBe(true);
    expect(reactivated.stoppedAt).toBeNull();
    expect(reactivated.dosage).toBe("100 mg");

    const updateAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, firstMedicationId),
          eq(auditLogs.action, "PATIENT_MEDICATION_UPDATED"),
        ),
      );
    expect(updateAudits).toHaveLength(2);
  });

  it("enforces clinical_alerts RBAC: 403 for SECRETARY/ADMIN-only and read-only for PSYCHOLOGIST", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      let readError: unknown;
      try {
        await listPatientMedications(deniedActor, patientId, clientMeta, db);
      } catch (error: unknown) {
        readError = error;
      }
      expect(readError).toBeInstanceOf(AuthorizationError);
      if (readError instanceof AuthorizationError) {
        expect(readError.statusCode).toBe(403);
      }

      let createError: unknown;
      try {
        await createPatientMedication(
          deniedActor,
          patientId,
          { medicationName: "Dipirona 500mg" },
          clientMeta,
          db,
        );
      } catch (error: unknown) {
        createError = error;
      }
      expect(createError).toBeInstanceOf(AuthorizationError);
      if (createError instanceof AuthorizationError) {
        expect(createError.statusCode).toBe(403);
      }

      let updateError: unknown;
      try {
        await updatePatientMedication(
          deniedActor,
          patientId,
          { medicationId: firstMedicationId, isActive: false },
          clientMeta,
          db,
        );
      } catch (error: unknown) {
        updateError = error;
      }
      expect(updateError).toBeInstanceOf(AuthorizationError);
      if (updateError instanceof AuthorizationError) {
        expect(updateError.statusCode).toBe(403);
      }
    }

    await expect(
      createPatientMedication(
        psychologistActor,
        patientId,
        { medicationName: "Sertralina 50mg" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updatePatientMedication(
        psychologistActor,
        patientId,
        { medicationId: firstMedicationId, isActive: false },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("rejects unknown patients, unknown medications, and malformed payloads", async () => {
    await expect(
      listPatientMedications(doctorActor, generateUuidV7(), clientMeta, db),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientMedication(
        doctorActor,
        generateUuidV7(),
        { medicationName: "Omeprazol 20mg" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      updatePatientMedication(
        doctorActor,
        patientId,
        { medicationId: generateUuidV7(), isActive: false },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(MedicationNotFoundError);

    await expect(
      createPatientMedication(
        doctorActor,
        patientId,
        { medicationName: "A" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updatePatientMedication(
        doctorActor,
        patientId,
        { medicationId: firstMedicationId },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
