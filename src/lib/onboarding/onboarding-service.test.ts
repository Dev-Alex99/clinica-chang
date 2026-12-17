import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, clinics, patientOnboardingLinks, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { listPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
import { buildValidCpf } from "@/test/cpf";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createOnboardingLink,
  hashOnboardingToken,
  listOnboardingLinks,
  ONBOARDING_EXISTING_PATIENT_MESSAGE_PT_BR,
  ONBOARDING_LINK_INVALID_MESSAGE_PT_BR,
  OnboardingLinkInvalidError,
  submitOnboardingRegistration,
  validateOnboardingToken,
} from "./onboarding-service";
import { grantTestChartAccess } from "@/test/chart-access";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-onboarding-service",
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

async function captureError(operation: Promise<unknown>): Promise<unknown> {
  return operation.then(
    () => undefined,
    (error: unknown) => error,
  );
}

function patientWithCpf(scope: TenantScope, cpf: string) {
  return scope.run(async (tx) => {
    const [row] = await tx.select().from(patients).where(eq(patients.cpf, cpf)).limit(1);
    return row;
  });
}

function onboardingLinkOf(scope: TenantScope, linkId: string) {
  return scope.run(async (tx) => {
    const [row] = await tx
      .select()
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.id, linkId))
      .limit(1);
    return row;
  });
}

function completedAuditsOf(scope: TenantScope, linkId: string) {
  return scope.run((tx) =>
    tx
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, linkId), eq(auditLogs.action, "ONBOARDING_LINK_COMPLETED")),
      ),
  );
}

describe("Patient onboarding links service integration tests", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorActor: AuthActor;

  /** The patient's pending reports, as a doctor who opened the chart with a reason reads them. */
  async function pendingReportsOf(patientId: string) {
    await grantTestChartAccess(clinicA.scope, doctorActor, patientId);
    return listPendingAllergyReports(clinicA.scope, doctorActor, patientId, clientMeta);
  }
  let psychologistActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;
  let secretaryOfB: AuthActor;

  let createdPatientCpf: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);

    secretaryActor = staffActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    adminActor = staffActor(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    doctorActor = await clinicalActor(clinicA, "CRM");
    psychologistActor = await clinicalActor(clinicA, "CRP");
    inactiveSecretaryActor = { ...secretaryActor, isActive: false };
    secretaryOfB = staffActor(await clinicB.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");

    createdPatientCpf = buildValidCpf(randomInt(150_000_000, 850_000_000));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("generates an onboarding link storing only sha256(token) at rest and records ONBOARDING_LINK_CREATED audit", async () => {
    const link = await createOnboardingLink(
      clinicA.scope,
      secretaryActor,
      {
        expectedName: `Paciente Pré-Cadastro ${runSuffix}`,
        expectedPhone: "(71) 99988-7766",
        expiresInHours: 24,
      },
      clientMeta,
    );

    expect(link.token.length).toBeGreaterThanOrEqual(40);
    expect(link.path).toBe(`/cadastro/${link.token}`);
    expect(link.expectedName).toBe(`Paciente Pré-Cadastro ${runSuffix}`);
    expect(link.expectedPhone).toBe("71999887766");

    const persisted = await onboardingLinkOf(clinicA.scope, link.id);
    expect(persisted?.tokenHash).toBe(hashOnboardingToken(link.token));
    expect(persisted?.tokenHash).not.toBe(link.token);
    expect(persisted?.usedAt).toBeNull();
    expect(persisted?.patientId).toBeNull();

    const auditRows = await clinicA.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.resourceId, link.id), eq(auditLogs.action, "ONBOARDING_LINK_CREATED")),
        ),
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(secretaryActor.userId);
    expect(auditRows[0]?.resourceType).toBe("patient_onboarding_link");

    const listed = await listOnboardingLinks(clinicA.scope, adminActor);
    expect(listed.find((item) => item.id === link.id)?.status).toBe("ACTIVE");
  });

  it("lists only the clinic's own onboarding links", async () => {
    const linkOfA = await createOnboardingLink(clinicA.scope, secretaryActor, {}, clientMeta);
    const linkOfB = await createOnboardingLink(clinicB.scope, secretaryOfB, {}, clientMeta);

    const listedInB = await listOnboardingLinks(clinicB.scope, secretaryOfB);
    expect(listedInB.map((item) => item.id)).toEqual([linkOfB.id]);
    expect(listedInB.some((item) => item.id === linkOfA.id)).toBe(false);
  });

  it("validates an active token publicly with its clinic's name and rejects unknown tokens with 404", async () => {
    const link = await createOnboardingLink(
      clinicA.scope,
      adminActor,
      { expectedName: `Validação Pública ${runSuffix}` },
      clientMeta,
    );

    const valid = await validateOnboardingToken(link.token, databases.app);
    expect(valid.valid).toBe(true);
    expect(valid.clinicName).toMatch(/^Clínica Teste /);
    const [clinicRow] = await databases.owner
      .select({ displayName: clinics.displayName })
      .from(clinics)
      .where(eq(clinics.id, clinicA.clinicId));
    expect(valid.clinicName).toBe(clinicRow?.displayName);
    expect(valid.expectedName).toBe(`Validação Pública ${runSuffix}`);
    expect(valid.expiresAt.getTime()).toBe(link.expiresAt.getTime());

    const unknownErr = await captureError(
      validateOnboardingToken("nonexistent-token-value-1234567890", databases.app),
    );
    expect(unknownErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (unknownErr instanceof OnboardingLinkInvalidError) {
      expect(unknownErr.statusCode).toBe(404);
      expect(unknownErr.userMessagePtBr).toBe(ONBOARDING_LINK_INVALID_MESSAGE_PT_BR);
    }
  });

  it("consumes a single-use token to create a patient, burns the token, audits completion, and rejects replay with 410", async () => {
    const link = await createOnboardingLink(
      clinicA.scope,
      secretaryActor,
      { expectedName: `Novo Paciente ${runSuffix}` },
      clientMeta,
    );

    await expect(
      submitOnboardingRegistration(
        link.token,
        {
          cpf: createdPatientCpf,
          fullName: `João Onboarding ${runSuffix}`,
          birthDate: "1990-05-14",
          biologicalSex: "MALE",
          motherName: "Maria Onboarding",
          phone: "(71) 99123-4567",
          privacyNoticeAcknowledged: false,
        },
        clientMeta,
        databases.app,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const submission = await submitOnboardingRegistration(
      link.token,
      {
        cpf: createdPatientCpf,
        fullName: `João Onboarding ${runSuffix}`,
        birthDate: "1990-05-14",
        biologicalSex: "MALE",
        motherName: "Maria Onboarding",
        phone: "(71) 99123-4567",
        addressCep: "40020-000",
        addressStreet: "Av. Sete de Setembro",
        addressNeighborhood: "Centro",
        addressCity: "Salvador",
        addressUf: "BA",
        reportedAllergies: "Dipirona e pólen",
        privacyNoticeAcknowledged: true,
      },
      clientMeta,
      databases.app,
    );

    expect(submission.status).toBe("CREATED");
    const createdPatientId = submission.patientId;
    if (createdPatientId === null) {
      throw new Error("expected a created patient id");
    }

    const createdPatient = await patientWithCpf(clinicA.scope, createdPatientCpf);
    expect(createdPatient?.id).toBe(createdPatientId);
    expect(createdPatient?.fullName).toBe(`João Onboarding ${runSuffix}`);
    expect(createdPatient?.createdBy).toBe(secretaryActor.userId);

    const burnedLink = await onboardingLinkOf(clinicA.scope, link.id);
    expect(burnedLink?.usedAt).not.toBeNull();
    expect(burnedLink?.patientId).toBe(createdPatientId);

    const completedAudits = await completedAuditsOf(clinicA.scope, link.id);
    expect(completedAudits).toHaveLength(1);
    expect(completedAudits[0]?.patientId).toBe(createdPatientId);
    expect(completedAudits[0]?.actorId).toBeNull();
    expect(JSON.stringify(completedAudits[0]?.metadata)).not.toMatch(/dipirona|pólen/i);

    const pendingReports = await pendingReportsOf(createdPatientId);
    expect(pendingReports.map(({ reportedText, source }) => ({ reportedText, source }))).toEqual([
      { reportedText: "Dipirona e pólen", source: "ONBOARDING" },
    ]);

    const replayError = await captureError(
      submitOnboardingRegistration(
        link.token,
        {
          fullName: `Replay Tentativa ${runSuffix}`,
          birthDate: "1990-05-14",
          biologicalSex: "MALE",
          motherName: "Maria Onboarding",
          phone: "(71) 99123-4567",
          privacyNoticeAcknowledged: true,
        },
        clientMeta,
        databases.app,
      ),
    );
    expect(replayError).toBeInstanceOf(OnboardingLinkInvalidError);
    if (replayError instanceof OnboardingLinkInvalidError) {
      expect(replayError.statusCode).toBe(410);
      expect(replayError.userMessagePtBr).toBe(ONBOARDING_LINK_INVALID_MESSAGE_PT_BR);
    }
  });

  it("creates the patient in the link's clinic: clinic A's link lands in A even though the CPF already exists in B", async () => {
    const cpf = buildValidCpf(randomInt(150_000_000, 850_000_000));
    const linkOfB = await createOnboardingLink(clinicB.scope, secretaryOfB, {}, clientMeta);
    const payload = {
      cpf,
      fullName: `Paciente Duas Clínicas ${runSuffix}`,
      birthDate: "1988-03-03",
      biologicalSex: "FEMALE" as const,
      motherName: "Mãe Duas Clínicas",
      phone: "(71) 99111-2222",
      privacyNoticeAcknowledged: true as const,
    };
    expect(
      (await submitOnboardingRegistration(linkOfB.token, payload, clientMeta, databases.app))
        .status,
    ).toBe("CREATED");

    const linkOfA = await createOnboardingLink(clinicA.scope, secretaryActor, {}, clientMeta);
    const inA = await submitOnboardingRegistration(
      linkOfA.token,
      payload,
      clientMeta,
      databases.app,
    );

    expect(inA.status).toBe("CREATED");
    expect((await patientWithCpf(clinicA.scope, cpf))?.id).toBe(inA.patientId);
    expect((await patientWithCpf(clinicB.scope, cpf))?.id).not.toBe(inA.patientId);
    expect(await completedAuditsOf(clinicB.scope, linkOfA.id)).toEqual([]);
    expect(await completedAuditsOf(clinicA.scope, linkOfA.id)).toHaveLength(1);
  });

  it("answers a token of a suspended clinic with the same 404 as an unknown token", async () => {
    const suspended = await createTestClinic(databases);
    const secretaryOfSuspended = staffActor(
      await suspended.fixtures.user({ roles: ["SECRETARY"] }),
      "SECRETARY",
    );
    const link = await createOnboardingLink(suspended.scope, secretaryOfSuspended, {}, clientMeta);
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, suspended.clinicId));

    for (const attempt of [
      validateOnboardingToken(link.token, databases.app),
      submitOnboardingRegistration(
        link.token,
        {
          fullName: `Clínica Suspensa ${runSuffix}`,
          birthDate: "1995-07-20",
          biologicalSex: "FEMALE",
          motherName: "Mãe Suspensa",
          phone: "71997776655",
          privacyNoticeAcknowledged: true,
        },
        clientMeta,
        databases.app,
      ),
    ]) {
      const error = await captureError(attempt);
      expect(error).toBeInstanceOf(OnboardingLinkInvalidError);
      if (error instanceof OnboardingLinkInvalidError) {
        expect(error.statusCode).toBe(404);
        expect(error.code).toBe("ONBOARDING_LINK_NOT_FOUND");
      }
    }
    expect((await onboardingLinkOf(suspended.scope, link.id))?.usedAt).toBeNull();
  });

  it("does not overwrite or expose existing patient data when CPF already exists, nor attach allergies without a matching birth date", async () => {
    const link = await createOnboardingLink(
      clinicA.scope,
      secretaryActor,
      { expectedName: `Paciente Existente ${runSuffix}` },
      clientMeta,
    );

    const result = await submitOnboardingRegistration(
      link.token,
      {
        cpf: createdPatientCpf,
        fullName: `Tentativa Sobrescrever ${runSuffix}`,
        birthDate: "1980-01-01",
        biologicalSex: "FEMALE",
        motherName: "Outra Mãe",
        phone: "(71) 98888-0000",
        reportedAllergies: "Látex",
        privacyNoticeAcknowledged: true,
      },
      clientMeta,
      databases.app,
    );

    expect(result.status).toBe("EXISTING_PATIENT");
    expect(result.patientId).toBeNull();
    expect(result.message).toBe(ONBOARDING_EXISTING_PATIENT_MESSAGE_PT_BR);

    const originalPatient = await patientWithCpf(clinicA.scope, createdPatientCpf);
    if (originalPatient === undefined) {
      throw new Error("expected the original patient");
    }
    expect(originalPatient.fullName).toBe(`João Onboarding ${runSuffix}`);
    expect(originalPatient.phone).toBe("71991234567");

    const usedLink = await onboardingLinkOf(clinicA.scope, link.id);
    expect(usedLink?.usedAt).not.toBeNull();
    expect(usedLink?.patientId).toBe(originalPatient.id);

    const pendingReports = await pendingReportsOf(originalPatient.id);
    expect(pendingReports.map((report) => report.reportedText)).toEqual(["Dipirona e pólen"]);

    const [completedAudit] = await completedAuditsOf(clinicA.scope, link.id);
    expect(completedAudit?.metadata).toMatchObject({
      matchedExistingPatient: true,
      hasReportedAllergies: true,
      allergyReportAttached: false,
    });
    expect(JSON.stringify(completedAudit?.metadata)).not.toMatch(/látex/i);
  });

  it("attaches reported allergies to an existing patient only when CPF and birth date both match", async () => {
    const link = await createOnboardingLink(clinicA.scope, secretaryActor, {}, clientMeta);

    const result = await submitOnboardingRegistration(
      link.token,
      {
        cpf: createdPatientCpf,
        fullName: `João Onboarding ${runSuffix}`,
        birthDate: "1990-05-14",
        biologicalSex: "MALE",
        motherName: "Maria Onboarding",
        phone: "(71) 99123-4567",
        reportedAllergies: "Amendoim",
        privacyNoticeAcknowledged: true,
      },
      clientMeta,
      databases.app,
    );

    expect(result.status).toBe("EXISTING_PATIENT");
    const originalPatient = await patientWithCpf(clinicA.scope, createdPatientCpf);
    if (originalPatient === undefined) {
      throw new Error("expected the original patient");
    }
    const pendingReports = await pendingReportsOf(originalPatient.id);
    expect(pendingReports.map((report) => report.reportedText)).toContain("Amendoim");
    const [completedAudit] = await completedAuditsOf(clinicA.scope, link.id);
    expect(completedAudit?.metadata).toMatchObject({ allergyReportAttached: true });
  });

  it("rejects expired onboarding tokens on both validation and submission with 410", async () => {
    const link = await createOnboardingLink(clinicA.scope, secretaryActor, {}, clientMeta);

    await clinicA.scope.run((tx) =>
      tx
        .update(patientOnboardingLinks)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(patientOnboardingLinks.id, link.id)),
    );

    const validateErr = await captureError(validateOnboardingToken(link.token, databases.app));
    expect(validateErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (validateErr instanceof OnboardingLinkInvalidError) {
      expect(validateErr.statusCode).toBe(410);
      expect(validateErr.reason).toBe("EXPIRED");
    }

    const submitErr = await captureError(
      submitOnboardingRegistration(
        link.token,
        {
          fullName: `Expirado ${runSuffix}`,
          birthDate: "1995-07-20",
          biologicalSex: "FEMALE",
          motherName: "Mãe Expirada",
          phone: "71997776655",
          privacyNoticeAcknowledged: true,
        },
        clientMeta,
        databases.app,
      ),
    );
    expect(submitErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (submitErr instanceof OnboardingLinkInvalidError) {
      expect(submitErr.statusCode).toBe(410);
      expect(submitErr.reason).toBe("EXPIRED");
    }

    const listed = await listOnboardingLinks(clinicA.scope, secretaryActor);
    expect(listed.find((item) => item.id === link.id)?.status).toBe("EXPIRED");
  });

  it("enforces RBAC denial for unauthorized or inactive roles", async () => {
    for (const actor of [doctorActor, psychologistActor, inactiveSecretaryActor]) {
      await expect(
        createOnboardingLink(clinicA.scope, actor, {}, clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(listOnboardingLinks(clinicA.scope, actor)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
    }
  });
});
