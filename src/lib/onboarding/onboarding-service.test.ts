import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, patientOnboardingLinks, patients, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { listPendingAllergyReports } from "@/lib/clinical/allergy-report-service";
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

describe("Patient onboarding links service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const numericSeed = (Number.parseInt(runSuffix.slice(-7), 16) % 700_000_000) + 150_000_000;

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-onboarding-service",
  };

  let createdPatientCpf: string;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: inject("testDatabaseUrl"),
    });
    db = drizzle(pool, { schema });

    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const doctorProfessionalId = generateUuidV7();
    const psychologistUserId = generateUuidV7();
    const psychologistProfessionalId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sec.onb.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Onboarding",
      },
      {
        id: adminUserId,
        email: `adm.onb.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Onboarding",
      },
      {
        id: doctorUserId,
        email: `doc.onb.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Onboarding",
      },
      {
        id: psychologistUserId,
        email: `psy.onb.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Psicóloga Onboarding",
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfessionalId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `O${runSuffix}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Dr. Onboarding — CRM-BA O${runSuffix}`,
      },
      {
        id: psychologistProfessionalId,
        userId: psychologistUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "251510",
        signatureTitlePt: `Psicóloga Onboarding — CRP-03/${runSuffix.slice(-6)}`,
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

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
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
      councilNumber: `O${runSuffix}`,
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

    inactiveSecretaryActor = {
      ...secretaryActor,
      isActive: false,
    };

    createdPatientCpf = buildValidCpf(numericSeed);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("generates an onboarding link storing only sha256(token) at rest and records ONBOARDING_LINK_CREATED audit", async () => {
    const link = await createOnboardingLink(
      secretaryActor,
      {
        expectedName: `Paciente Pré-Cadastro ${runSuffix}`,
        expectedPhone: "(71) 99988-7766",
        expiresInHours: 24,
      },
      clientMeta,
      db,
    );

    expect(link.token.length).toBeGreaterThanOrEqual(40);
    expect(link.path).toBe(`/cadastro/${link.token}`);
    expect(link.expectedName).toBe(`Paciente Pré-Cadastro ${runSuffix}`);
    expect(link.expectedPhone).toBe("71999887766");

    const [persisted] = await db
      .select()
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.id, link.id))
      .limit(1);

    expect(persisted).toBeDefined();
    expect(persisted?.tokenHash).toBe(hashOnboardingToken(link.token));
    expect(persisted?.tokenHash).not.toBe(link.token);
    expect(persisted?.usedAt).toBeNull();
    expect(persisted?.patientId).toBeNull();

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, link.id),
          eq(auditLogs.action, "ONBOARDING_LINK_CREATED"),
        ),
      );

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(secretaryActor.userId);
    expect(auditRows[0]?.resourceType).toBe("patient_onboarding_link");

    const listed = await listOnboardingLinks(adminActor, db);
    const matching = listed.find((item) => item.id === link.id);
    expect(matching).toBeDefined();
    expect(matching?.status).toBe("ACTIVE");
  });

  it("validates an active token publicly and rejects unknown tokens with 404", async () => {
    const link = await createOnboardingLink(
      adminActor,
      { expectedName: `Validação Pública ${runSuffix}` },
      clientMeta,
      db,
    );

    const valid = await validateOnboardingToken(link.token, db);
    expect(valid.valid).toBe(true);
    expect(valid.clinicName.length).toBeGreaterThan(0);
    expect(valid.expectedName).toBe(`Validação Pública ${runSuffix}`);
    expect(valid.expiresAt.getTime()).toBe(link.expiresAt.getTime());

    let unknownErr: unknown;
    try {
      await validateOnboardingToken("nonexistent-token-value-1234567890", db);
    } catch (error: unknown) {
      unknownErr = error;
    }

    expect(unknownErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (unknownErr instanceof OnboardingLinkInvalidError) {
      expect(unknownErr.statusCode).toBe(404);
      expect(unknownErr.userMessagePtBr).toBe(ONBOARDING_LINK_INVALID_MESSAGE_PT_BR);
    }
  });

  it("consumes a single-use token to create a patient, burns the token, audits completion, and rejects replay with 410", async () => {
    const link = await createOnboardingLink(
      secretaryActor,
      { expectedName: `Novo Paciente ${runSuffix}` },
      clientMeta,
      db,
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
          lgpdConsent: false,
        },
        clientMeta,
        db,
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
        lgpdConsent: true,
      },
      clientMeta,
      db,
    );

    expect(submission.status).toBe("CREATED");
    expect(submission.patientId).not.toBeNull();

    const [createdPatient] = await db
      .select()
      .from(patients)
      .where(eq(patients.id, submission.patientId!))
      .limit(1);

    expect(createdPatient).toBeDefined();
    expect(createdPatient?.cpf).toBe(createdPatientCpf);
    expect(createdPatient?.fullName).toBe(`João Onboarding ${runSuffix}`);
    expect(createdPatient?.createdBy).toBe(secretaryActor.userId);

    const [burnedLink] = await db
      .select()
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.id, link.id))
      .limit(1);

    expect(burnedLink?.usedAt).not.toBeNull();
    expect(burnedLink?.patientId).toBe(submission.patientId);

    const completedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, link.id),
          eq(auditLogs.action, "ONBOARDING_LINK_COMPLETED"),
        ),
      );

    expect(completedAudits).toHaveLength(1);
    expect(completedAudits[0]?.patientId).toBe(submission.patientId);
    expect(completedAudits[0]?.actorId).toBeNull();
    expect(JSON.stringify(completedAudits[0]?.metadata)).not.toMatch(/dipirona|pólen/i);

    const pendingReports = await listPendingAllergyReports(
      doctorActor,
      submission.patientId!,
      clientMeta,
      db,
    );
    expect(pendingReports.map(({ reportedText, source }) => ({ reportedText, source }))).toEqual([
      { reportedText: "Dipirona e pólen", source: "ONBOARDING" },
    ]);

    let replayError: unknown;
    try {
      await submitOnboardingRegistration(
        link.token,
        {
          fullName: `Replay Tentativa ${runSuffix}`,
          birthDate: "1990-05-14",
          biologicalSex: "MALE",
          motherName: "Maria Onboarding",
          phone: "(71) 99123-4567",
          lgpdConsent: true,
        },
        clientMeta,
        db,
      );
    } catch (error: unknown) {
      replayError = error;
    }

    expect(replayError).toBeInstanceOf(OnboardingLinkInvalidError);
    if (replayError instanceof OnboardingLinkInvalidError) {
      expect(replayError.statusCode).toBe(410);
      expect(replayError.userMessagePtBr).toBe(ONBOARDING_LINK_INVALID_MESSAGE_PT_BR);
    }
  });

  it("does not overwrite or expose existing patient data when CPF already exists, nor attach allergies without a matching birth date", async () => {
    const link = await createOnboardingLink(
      secretaryActor,
      { expectedName: `Paciente Existente ${runSuffix}` },
      clientMeta,
      db,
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
        lgpdConsent: true,
      },
      clientMeta,
      db,
    );

    expect(result.status).toBe("EXISTING_PATIENT");
    expect(result.patientId).toBeNull();
    expect(result.message).toBe(ONBOARDING_EXISTING_PATIENT_MESSAGE_PT_BR);

    const [originalPatient] = await db
      .select()
      .from(patients)
      .where(eq(patients.cpf, createdPatientCpf))
      .limit(1);

    expect(originalPatient?.fullName).toBe(`João Onboarding ${runSuffix}`);
    expect(originalPatient?.phone).toBe("71991234567");

    const [usedLink] = await db
      .select()
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.id, link.id))
      .limit(1);

    expect(usedLink?.usedAt).not.toBeNull();
    expect(usedLink?.patientId).toBe(originalPatient?.id);

    const pendingReports = await listPendingAllergyReports(
      doctorActor,
      originalPatient!.id,
      clientMeta,
      db,
    );
    expect(pendingReports.map((report) => report.reportedText)).toEqual(["Dipirona e pólen"]);

    const [completedAudit] = await db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, link.id), eq(auditLogs.action, "ONBOARDING_LINK_COMPLETED")),
      );
    expect(completedAudit?.metadata).toMatchObject({
      matchedExistingPatient: true,
      hasReportedAllergies: true,
      allergyReportAttached: false,
    });
    expect(JSON.stringify(completedAudit?.metadata)).not.toMatch(/látex/i);
  });

  it("attaches reported allergies to an existing patient only when CPF and birth date both match", async () => {
    const link = await createOnboardingLink(secretaryActor, {}, clientMeta, db);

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
        lgpdConsent: true,
      },
      clientMeta,
      db,
    );

    expect(result.status).toBe("EXISTING_PATIENT");
    const [originalPatient] = await db
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.cpf, createdPatientCpf))
      .limit(1);
    const pendingReports = await listPendingAllergyReports(doctorActor, originalPatient!.id, clientMeta, db);
    expect(pendingReports.map((report) => report.reportedText)).toContain("Amendoim");
    const [completedAudit] = await db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, link.id), eq(auditLogs.action, "ONBOARDING_LINK_COMPLETED")));
    expect(completedAudit?.metadata).toMatchObject({ allergyReportAttached: true });
  });

  it("rejects expired onboarding tokens on both validation and submission with 410", async () => {
    const link = await createOnboardingLink(secretaryActor, {}, clientMeta, db);

    await db
      .update(patientOnboardingLinks)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(patientOnboardingLinks.id, link.id));

    let validateErr: unknown;
    try {
      await validateOnboardingToken(link.token, db);
    } catch (error: unknown) {
      validateErr = error;
    }
    expect(validateErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (validateErr instanceof OnboardingLinkInvalidError) {
      expect(validateErr.statusCode).toBe(410);
      expect(validateErr.reason).toBe("EXPIRED");
    }

    let submitErr: unknown;
    try {
      await submitOnboardingRegistration(
        link.token,
        {
          fullName: `Expirado ${runSuffix}`,
          birthDate: "1995-07-20",
          biologicalSex: "FEMALE",
          motherName: "Mãe Expirada",
          phone: "71997776655",
          lgpdConsent: true,
        },
        clientMeta,
        db,
      );
    } catch (error: unknown) {
      submitErr = error;
    }
    expect(submitErr).toBeInstanceOf(OnboardingLinkInvalidError);
    if (submitErr instanceof OnboardingLinkInvalidError) {
      expect(submitErr.statusCode).toBe(410);
      expect(submitErr.reason).toBe("EXPIRED");
    }

    const listed = await listOnboardingLinks(secretaryActor, db);
    const expiredItem = listed.find((item) => item.id === link.id);
    expect(expiredItem?.status).toBe("EXPIRED");
  });

  it("enforces RBAC denial for unauthorized or inactive roles", async () => {
    await expect(
      createOnboardingLink(doctorActor, {}, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createOnboardingLink(psychologistActor, {}, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createOnboardingLink(inactiveSecretaryActor, {}, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(listOnboardingLinks(doctorActor, db)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(listOnboardingLinks(psychologistActor, db)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(listOnboardingLinks(inactiveSecretaryActor, db)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });
});
