import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { grantTestChartAccess } from "@/test/chart-access";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createPatientMedication,
  listPatientMedications,
  MedicationNotFoundError,
  updatePatientMedication,
} from "./medications-service";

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

async function clinicalActorIn(
  databases: TestDatabases,
  clinic: TestClinic,
  councilType: "CRM" | "CRP",
  fullName: string,
): Promise<AuthActor> {
  const { userId, professionalId } = await clinic.fixtures.professional({ councilType });
  await databases.owner.update(users).set({ fullName }).where(eq(users.id, userId));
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

describe("Patient active medications service integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;

  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorOfOtherClinic: AuthActor;
  let patientId: string;
  let firstMedicationId: string;
  let secondMedicationId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-medications-service",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);

    doctorActor = await clinicalActorIn(databases, clinic, "CRM", "Dr. Carlos Chang Medicamentos");
    psychologistActor = await clinicalActorIn(
      databases,
      clinic,
      "CRP",
      "Dra. Helena Psicóloga Medicamentos",
    );
    secretaryActor = staffActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    adminActor = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    doctorOfOtherClinic = await clinicalActorIn(
      databases,
      otherClinic,
      "CRM",
      "Dra. Outra Clínica",
    );

    patientId = await clinic.fixtures.patient();
    await grantTestChartAccess(clinic.scope, doctorActor, patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates and lists medications with atomic audit logs", async () => {
    const first = await createPatientMedication(
      clinic.scope,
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
      clinic.scope,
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
    );
    secondMedicationId = second.id;

    const listedByDoctor = await listPatientMedications(
      clinic.scope,
      doctorActor,
      patientId,
      clientMeta,
    );
    expect(listedByDoctor).toHaveLength(2);

    await expect(
      listPatientMedications(clinic.scope, psychologistActor, patientId, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const createdAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, first.id), eq(auditLogs.action, "PATIENT_MEDICATION_CREATED")),
      );
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.patientId).toBe(patientId);
    expect(createdAudits[0]?.resourceType).toBe("patient_medication");

    const viewedAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "PATIENT_MEDICATIONS_VIEWED")),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(1);
  });

  it("stops and reactivates medications, ordering active first then stopped", async () => {
    const stopped = await updatePatientMedication(
      clinic.scope,
      doctorActor,
      patientId,
      {
        medicationId: firstMedicationId,
        isActive: false,
        notes: "Substituída por anlodipino.",
      },
      clientMeta,
    );

    expect(stopped.id).toBe(firstMedicationId);
    expect(stopped.isActive).toBe(false);
    expect(stopped.stoppedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stopped.notes).toBe("Substituída por anlodipino.");

    const ordered = await listPatientMedications(clinic.scope, doctorActor, patientId, clientMeta);
    expect(ordered).toHaveLength(2);
    expect(ordered[0]?.id).toBe(secondMedicationId);
    expect(ordered[0]?.isActive).toBe(true);
    expect(ordered[1]?.id).toBe(firstMedicationId);
    expect(ordered[1]?.isActive).toBe(false);

    const reactivated = await updatePatientMedication(
      clinic.scope,
      doctorActor,
      patientId,
      {
        medicationId: firstMedicationId,
        isActive: true,
        dosage: "100 mg",
        frequency: "1x ao dia",
      },
      clientMeta,
    );

    expect(reactivated.isActive).toBe(true);
    expect(reactivated.stoppedAt).toBeNull();
    expect(reactivated.dosage).toBe("100 mg");

    const updateAudits = await databases.owner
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

  it("enforces clinical_alerts RBAC: 403 for SECRETARY/ADMIN-only and no writes for PSYCHOLOGIST", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      let readError: unknown;
      try {
        await listPatientMedications(clinic.scope, deniedActor, patientId, clientMeta);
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
          clinic.scope,
          deniedActor,
          patientId,
          { medicationName: "Dipirona 500mg" },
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
        await updatePatientMedication(
          clinic.scope,
          deniedActor,
          patientId,
          { medicationId: firstMedicationId, isActive: false },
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

    await expect(
      createPatientMedication(
        clinic.scope,
        psychologistActor,
        patientId,
        { medicationName: "Sertralina 50mg" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updatePatientMedication(
        clinic.scope,
        psychologistActor,
        patientId,
        { medicationId: firstMedicationId, isActive: false },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("rejects unknown patients, unknown medications, and malformed payloads", async () => {
    await expect(
      listPatientMedications(clinic.scope, doctorActor, generateUuidV7(), clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createPatientMedication(
        clinic.scope,
        doctorActor,
        generateUuidV7(),
        { medicationName: "Omeprazol 20mg" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      updatePatientMedication(
        clinic.scope,
        doctorActor,
        patientId,
        { medicationId: generateUuidV7(), isActive: false },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(MedicationNotFoundError);

    await expect(
      createPatientMedication(
        clinic.scope,
        doctorActor,
        patientId,
        { medicationName: "A" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updatePatientMedication(
        clinic.scope,
        doctorActor,
        patientId,
        { medicationId: firstMedicationId },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("answers NotFound when another clinic reads, records or updates this clinic's medications, and changes nothing", async () => {
    await expect(
      listPatientMedications(otherClinic.scope, doctorOfOtherClinic, patientId, clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      createPatientMedication(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        { medicationName: "Dipirona" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updatePatientMedication(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        { medicationId: firstMedicationId, isActive: false },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const listed = await listPatientMedications(clinic.scope, doctorActor, patientId, clientMeta);
    expect(listed.map((item) => item.id).sort()).toEqual(
      [firstMedicationId, secondMedicationId].sort(),
    );
    expect(listed.find((item) => item.id === firstMedicationId)?.isActive).toBe(true);
  });
});
