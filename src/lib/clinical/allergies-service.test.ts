import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  AllergyNotFoundError,
  createPatientAllergy,
  listPatientAllergies,
  updatePatientAllergy,
} from "./allergies-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-allergies-service",
};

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

describe("Patient allergies (persistent clinical alerts) service", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let doctorActor: AuthActor;
  let doctorOfOtherClinic: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let patientId: string;
  let allergyId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    doctorActor = await doctorIn(databases, clinic, "Dr. Carlos Chang Teste");
    doctorOfOtherClinic = await doctorIn(databases, otherClinic, "Dra. Outra Clínica");
    secretaryActor = staffActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    adminActor = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    patientId = await clinic.fixtures.patient();
    await grantTestChartAccess(clinic.scope, doctorActor, patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("performs patient allergy CRUD with audit logs", async () => {
    const created = await createPatientAllergy(
      clinic.scope,
      doctorActor,
      patientId,
      {
        category: "MEDICATION",
        substance: "Dipirona sódica",
        reaction: "Angioedema periorbital",
        severity: "SEVERE",
      },
      clientMeta,
    );
    allergyId = created.id;

    expect(created.substance).toBe("Dipirona sódica");
    expect(created.severity).toBe("SEVERE");
    expect(created.status).toBe("ACTIVE");
    expect(created.recordedByProfessional.fullName).toBe("Dr. Carlos Chang Teste");

    const listed = await listPatientAllergies(clinic.scope, doctorActor, patientId, clientMeta);
    expect(listed.map((allergy) => allergy.id)).toEqual([created.id]);

    const updated = await updatePatientAllergy(
      clinic.scope,
      doctorActor,
      patientId,
      created.id,
      {
        severity: "LIFE_THREATENING",
        status: "ACTIVE",
        reaction: "Angioedema e broncoespasmo",
      },
      clientMeta,
    );

    expect(updated.severity).toBe("LIFE_THREATENING");
    expect(updated.reaction).toBe("Angioedema e broncoespasmo");

    const allergyAudits = await clinic.scope.run((tx) =>
      tx
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, created.id)),
    );
    expect(allergyAudits.map((audit) => audit.action).sort()).toEqual([
      "PATIENT_ALLERGY_CREATED",
      "PATIENT_ALLERGY_UPDATED",
    ]);
  });

  it("denies SECRETARY and ADMIN-only actors with 403", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      await expect(
        listPatientAllergies(clinic.scope, deniedActor, patientId, clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        createPatientAllergy(
          clinic.scope,
          deniedActor,
          patientId,
          { category: "FOOD", substance: "Camarão", severity: "MODERATE" },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });

  it("answers NotFound for an unknown patient or allergy", async () => {
    await expect(
      listPatientAllergies(clinic.scope, doctorActor, generateUuidV7(), clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updatePatientAllergy(
        clinic.scope,
        doctorActor,
        patientId,
        generateUuidV7(),
        { severity: "MILD" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AllergyNotFoundError);
  });

  it("answers NotFound when another clinic reads, records or updates this clinic's allergies, and changes nothing", async () => {
    await expect(
      listPatientAllergies(otherClinic.scope, doctorOfOtherClinic, patientId, clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      createPatientAllergy(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        { category: "FOOD", substance: "Amendoim", severity: "SEVERE" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updatePatientAllergy(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        allergyId,
        { status: "RESOLVED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const listed = await listPatientAllergies(clinic.scope, doctorActor, patientId, clientMeta);
    expect(listed.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: allergyId, status: "ACTIVE" },
    ]);
  });
});
