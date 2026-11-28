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
  ciap2Codes,
  cid10Codes,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { ClinicalValidationError } from "./clinical-service";
import {
  ConditionNotFoundError,
  createPatientCondition,
  listPatientConditions,
  updatePatientCondition,
} from "./conditions-service";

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

describe("Patient chronic conditions service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let patientId: string;
  let createdConditionId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-conditions-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc.cond.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Carlos Chang Condições",
      },
      {
        id: secretaryUserId,
        email: `sec.cond.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Condições Teste",
      },
      {
        id: adminUserId,
        email: `adm.cond.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Condições Teste",
      },
    ]);

    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `M${runSuffix.slice(-6)}`,
      councilUf: "BA",
      cboCode: "225125",
      signatureTitlePt: `Dr. Carlos Chang Condições — CRM-BA M${runSuffix.slice(-6)}`,
    });

    await db
      .insert(cid10Codes)
      .values([
        {
          code: "I10",
          descriptionPt: "Hipertensão essencial (primária)",
          category: "I10",
        },
        {
          code: "E11",
          descriptionPt: "Diabetes mellitus não-insulino-dependente",
          category: "E11",
        },
      ])
      .onConflictDoNothing({ target: cid10Codes.code });

    await db
      .insert(ciap2Codes)
      .values([
        {
          code: "K86",
          descriptionPt: "Hipertensão sem complicações",
          chapter: "K",
          component: 7,
        },
      ])
      .onConflictDoNothing({ target: ciap2Codes.code });

    patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Condições ${runSuffix}`,
      birthDate: "1975-08-21",
      biologicalSex: "MALE",
      motherName: "Ana Teste",
      phone: "71999998888",
      createdBy: secretaryUserId,
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `M${runSuffix.slice(-6)}`,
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

  it("creates and lists chronic conditions with atomic audit logs", async () => {
    const created = await createPatientCondition(
      doctorActor,
      patientId,
      {
        description: "Hipertensão arterial sistêmica",
        cid10Code: "i10",
        ciap2Code: "k86",
        diagnosedAt: "2021-05-10",
        notes: "Em uso regular de losartana 50mg/dia.",
      },
      clientMeta,
      db,
    );

    createdConditionId = created.id;

    expect(created.patientId).toBe(patientId);
    expect(created.description).toBe("Hipertensão arterial sistêmica");
    expect(created.cid10Code).toBe("I10");
    expect(created.ciap2Code).toBe("K86");
    expect(created.clinicalStatus).toBe("ACTIVE");
    expect(created.onsetDate).toBe("2021-05-10");
    expect(created.notes).toBe("Em uso regular de losartana 50mg/dia.");
    expect(created.recordedByProfessional.fullName).toBe("Dr. Carlos Chang Condições");
    expect(created.recordedByProfessional.councilType).toBe("CRM");

    const listed = await listPatientConditions(doctorActor, patientId, clientMeta, db);
    expect(listed.length).toBeGreaterThanOrEqual(1);
    expect(listed.some((item) => item.id === created.id)).toBe(true);

    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PATIENT_CONDITION_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.patientId).toBe(patientId);
    expect(createdAudits[0]?.resourceType).toBe("patient_condition");

    const viewedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "PATIENT_CONDITIONS_VIEWED"),
        ),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(1);
  });

  it("resolves and reactivates a chronic condition with audit trail", async () => {
    const resolved = await updatePatientCondition(
      doctorActor,
      patientId,
      {
        conditionId: createdConditionId,
        clinicalStatus: "RESOLVED",
        notes: "Pressão arterial normalizada após mudança de estilo de vida.",
      },
      clientMeta,
      db,
    );

    expect(resolved.id).toBe(createdConditionId);
    expect(resolved.clinicalStatus).toBe("RESOLVED");
    expect(resolved.notes).toContain("normalizada");

    const reactivated = await updatePatientCondition(
      doctorActor,
      patientId,
      {
        conditionId: createdConditionId,
        clinicalStatus: "ACTIVE",
        notes: "Recidiva pressórica em consulta de retorno.",
      },
      clientMeta,
      db,
    );

    expect(reactivated.id).toBe(createdConditionId);
    expect(reactivated.clinicalStatus).toBe("ACTIVE");
    expect(reactivated.notes).toContain("Recidiva");

    const updateAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, createdConditionId),
          eq(auditLogs.action, "PATIENT_CONDITION_UPDATED"),
        ),
      );
    expect(updateAudits).toHaveLength(2);
  });

  it("rejects unknown patients, unknown conditions, invalid catalog codes, and malformed payloads", async () => {
    await expect(
      listPatientConditions(doctorActor, generateUuidV7(), clientMeta, db),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        doctorActor,
        generateUuidV7(),
        { description: "Asma brônquica" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        doctorActor,
        patientId,
        { description: "Condição com CID inexistente", cid10Code: "Z99.9" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    await expect(
      updatePatientCondition(
        doctorActor,
        patientId,
        { conditionId: generateUuidV7(), clinicalStatus: "RESOLVED" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ConditionNotFoundError);

    await expect(
      createPatientCondition(
        doctorActor,
        patientId,
        { description: "A" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updatePatientCondition(
        doctorActor,
        patientId,
        { conditionId: createdConditionId },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("denies SECRETARY and ADMIN-only actors with 403 AuthorizationError", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      let readError: unknown;
      try {
        await listPatientConditions(deniedActor, patientId, clientMeta, db);
      } catch (error: unknown) {
        readError = error;
      }
      expect(readError).toBeInstanceOf(AuthorizationError);
      if (readError instanceof AuthorizationError) {
        expect(readError.statusCode).toBe(403);
      }

      let createError: unknown;
      try {
        await createPatientCondition(
          deniedActor,
          patientId,
          { description: "Diabetes mellitus tipo 2", cid10Code: "E11" },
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
        await updatePatientCondition(
          deniedActor,
          patientId,
          { conditionId: createdConditionId, clinicalStatus: "RESOLVED" },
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
  });
});
