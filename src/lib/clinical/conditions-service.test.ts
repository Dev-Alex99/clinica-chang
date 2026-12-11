import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, ciap2Codes, cid10Codes, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { grantTestChartAccess } from "@/test/chart-access";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError } from "./clinical-service";
import {
  ConditionNotFoundError,
  createPatientCondition,
  listPatientConditions,
  updatePatientCondition,
} from "./conditions-service";

function staffActor(userId: string, role: "SECRETARY" | "ADMIN"): AuthActor {
  return {
    userId,
    roles: [role],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

async function doctorIn(
  databases: TestDatabases,
  clinic: TestClinic,
  fullName: string,
): Promise<AuthActor> {
  const { userId, professionalId } = await clinic.fixtures.professional({ councilType: "CRM" });
  await databases.owner.update(users).set({ fullName }).where(eq(users.id, userId));
  return {
    userId,
    roles: ["DOCTOR"],
    isActive: true,
    professionalId,
    councilType: "CRM",
    councilNumber: "TESTE-123",
    councilActive: true,
  };
}

describe("Patient chronic conditions service integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;

  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorOfOtherClinic: AuthActor;
  let patientId: string;
  let createdConditionId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-conditions-service",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);

    doctorActor = await doctorIn(databases, clinic, "Dr. Carlos Chang Condições");
    secretaryActor = staffActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    adminActor = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    doctorOfOtherClinic = await doctorIn(databases, otherClinic, "Dra. Outra Clínica");

    // CID-10 and CIAP-2 are global catalogs, shared by every clinic.
    await databases.owner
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

    await databases.owner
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

    patientId = await clinic.fixtures.patient();
    await grantTestChartAccess(clinic.scope, doctorActor, patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates and lists chronic conditions with atomic audit logs", async () => {
    const created = await createPatientCondition(
      clinic.scope,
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

    const listed = await listPatientConditions(clinic.scope, doctorActor, patientId, clientMeta);
    expect(listed.length).toBeGreaterThanOrEqual(1);
    expect(listed.some((item) => item.id === created.id)).toBe(true);

    const createdAudits = await databases.owner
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

    const viewedAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "PATIENT_CONDITIONS_VIEWED")),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(1);
  });

  it("resolves and reactivates a chronic condition with audit trail", async () => {
    const resolved = await updatePatientCondition(
      clinic.scope,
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
      clinic.scope,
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

    const updateAudits = await databases.owner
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
      listPatientConditions(clinic.scope, doctorActor, generateUuidV7(), clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        clinic.scope,
        doctorActor,
        generateUuidV7(),
        { description: "Asma brônquica" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientCondition(
        clinic.scope,
        doctorActor,
        patientId,
        { description: "Condição com CID inexistente", cid10Code: "U99.9" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    await expect(
      updatePatientCondition(
        clinic.scope,
        doctorActor,
        patientId,
        { conditionId: generateUuidV7(), clinicalStatus: "RESOLVED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ConditionNotFoundError);

    await expect(
      createPatientCondition(
        clinic.scope,
        doctorActor,
        patientId,
        { description: "A" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updatePatientCondition(
        clinic.scope,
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
        await listPatientConditions(clinic.scope, deniedActor, patientId, clientMeta);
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
          clinic.scope,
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
          clinic.scope,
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

  it("answers NotFound when another clinic reads, records or updates this clinic's conditions, and changes nothing", async () => {
    await expect(
      listPatientConditions(otherClinic.scope, doctorOfOtherClinic, patientId, clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      createPatientCondition(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        { description: "Asma brônquica" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updatePatientCondition(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        { conditionId: createdConditionId, clinicalStatus: "RESOLVED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const listed = await listPatientConditions(clinic.scope, doctorActor, patientId, clientMeta);
    expect(listed.map(({ id, clinicalStatus }) => ({ id, clinicalStatus }))).toEqual([
      { id: createdConditionId, clinicalStatus: "ACTIVE" },
    ]);
  });
});
