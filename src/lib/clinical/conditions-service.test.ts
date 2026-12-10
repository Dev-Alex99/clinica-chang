import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import {
  auditLogs,
  ciap2Codes,
  cid10Codes,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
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

describe("Patient chronic conditions service integration tests", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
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
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await scope.run((tx) =>
      tx.insert(users).values([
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
      ]),
    );

    await scope.run((tx) =>
      tx.insert(professionals).values({
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `M${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Dr. Carlos Chang Condições — CRM-BA M${runSuffix.slice(-6)}`,
      }),
    );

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
    await scope.run((tx) =>
      tx.insert(patients).values({
        id: patientId,
        fullName: `Paciente Condições ${runSuffix}`,
        birthDate: "1975-08-21",
        biologicalSex: "MALE",
        motherName: "Ana Teste",
        phone: "71999998888",
        createdBy: secretaryUserId,
      }),
    );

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
    await databases.end();
  });

  it("creates and lists chronic conditions with atomic audit logs", async () => {
    const created = await createPatientCondition(
      scope,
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

    const listed = await listPatientConditions(scope, doctorActor, patientId, clientMeta);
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
      scope,
      doctorActor,
      patientId,
      {
        conditionId: createdConditionId,
        clinicalStatus: "RESOLVED",
        notes: "Pressão arterial normalizada após mudança de estilo de vida.",
      },
      clientMeta,
    );

    expect(resolved.id).toBe(createdConditionId);
    expect(resolved.clinicalStatus).toBe("RESOLVED");
    expect(resolved.notes).toContain("normalizada");

    const reactivated = await updatePatientCondition(
      scope,
      doctorActor,
      patientId,
      {
        conditionId: createdConditionId,
        clinicalStatus: "ACTIVE",
        notes: "Recidiva pressórica em consulta de retorno.",
      },
      clientMeta,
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
      listPatientConditions(scope, doctorActor, generateUuidV7(), clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        scope,
        doctorActor,
        generateUuidV7(),
        { description: "Asma brônquica" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        scope,
        doctorActor,
        patientId,
        { description: "Condição com CID inexistente", cid10Code: "Z99.9" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    await expect(
      updatePatientCondition(
        scope,
        doctorActor,
        patientId,
        { conditionId: generateUuidV7(), clinicalStatus: "RESOLVED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ConditionNotFoundError);

    await expect(
      createPatientCondition(
        scope,
        doctorActor,
        patientId,
        { description: "A" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updatePatientCondition(
        scope,
        doctorActor,
        patientId,
        { conditionId: createdConditionId },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("denies SECRETARY and ADMIN-only actors with 403 AuthorizationError", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      let readError: unknown;
      try {
        await listPatientConditions(scope, deniedActor, patientId, clientMeta);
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
          scope,
          deniedActor,
          patientId,
          { description: "Diabetes mellitus tipo 2", cid10Code: "E11" },
          clientMeta,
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
          scope,
          deniedActor,
          patientId,
          { conditionId: createdConditionId, clinicalStatus: "RESOLVED" },
          clientMeta,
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
