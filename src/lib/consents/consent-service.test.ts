import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, consentTerms, patients, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  ConsentSignatureInvalidError,
  ConsentTermConflictError,
  ConsentTermGoneError,
  ConsentTermNotFoundError,
  createConsentTerm,
  getPublicConsentByToken,
  hashConsentToken,
  listPatientConsents,
  renderConsentTermPdf,
} from "./consent-service";
import { signPublicConsentByToken } from "./consent-signing";
import { getTcleTemplate, TCLE_TEMPLATES } from "./tcle-templates";
import { grantTestChartAccess } from "@/test/chart-access";

// Valid minimal 1x1 PNG image encoded as base64 data URL
const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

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

describe("TCLE consent service & touch-signature PDF integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const numericSeed = (Number.parseInt(runSuffix.slice(-7), 16) % 700_000_000) + 120_000_000;

  let doctorActor: AuthActor;
  let psychologistOwnerActor: AuthActor;
  let psychologistOtherActor: AuthActor;
  let secretaryActor: AuthActor;

  let patientId: string;
  let patientCpf: string;

  const staffMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-consent-staff",
  };

  const publicPatientMeta: RequestClientMetadata = {
    ipAddress: "192.168.10.42",
    userAgent: "vitest-consent-tablet",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);

    // The fixtures are written as the app role inside the clinic's scope.
    await clinic.scope.run(async (db) => {
      const doctorUserId = generateUuidV7();
      const doctorProfId = generateUuidV7();
      const psyOwnerUserId = generateUuidV7();
      const psyOwnerProfId = generateUuidV7();
      const psyOtherUserId = generateUuidV7();
      const psyOtherProfId = generateUuidV7();
      const secretaryUserId = generateUuidV7();

      const dummyHash =
        "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

      await db.insert(users).values([
        {
          id: doctorUserId,
          email: `doc.tcle.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Dra. Renata Chang",
        },
        {
          id: psyOwnerUserId,
          email: `psy1.tcle.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Psi. Camila Souza",
        },
        {
          id: psyOtherUserId,
          email: `psy2.tcle.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Psi. Lucas Mendes",
        },
        {
          id: secretaryUserId,
          email: `sec.tcle.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Secretária TCLE",
        },
      ]);

      const crmNum = `7${runSuffix.slice(-8)}`;
      const crp1Num = `03/${runSuffix.slice(-8)}A`;
      const crp2Num = `03/${runSuffix.slice(-8)}B`;

      await db.insert(professionals).values([
        {
          id: doctorProfId,
          userId: doctorUserId,
          councilType: "CRM",
          councilNumber: crmNum,
          councilUf: "BA",
          rqeNumber: "19422",
          cboCode: "225125",
          signatureTitlePt: "Médica Alergologista e Imunologista",
        },
        {
          id: psyOwnerProfId,
          userId: psyOwnerUserId,
          councilType: "CRP",
          councilNumber: crp1Num,
          councilUf: "BA",
          cboCode: "251510",
          signatureTitlePt: "Psicóloga Clínica",
        },
        {
          id: psyOtherProfId,
          userId: psyOtherUserId,
          councilType: "CRP",
          councilNumber: crp2Num,
          councilUf: "BA",
          cboCode: "251510",
          signatureTitlePt: "Psicólogo Clínico",
        },
      ]);

      doctorActor = {
        userId: doctorUserId,
        roles: ["DOCTOR"],
        activeRole: "DOCTOR",
        isActive: true,
        professionalId: doctorProfId,
        councilType: "CRM",
        councilNumber: crmNum,
        councilActive: true,
      };

      psychologistOwnerActor = {
        userId: psyOwnerUserId,
        roles: ["PSYCHOLOGIST"],
        activeRole: "PSYCHOLOGIST",
        isActive: true,
        professionalId: psyOwnerProfId,
        councilType: "CRP",
        councilNumber: crp1Num,
        councilActive: true,
      };

      psychologistOtherActor = {
        userId: psyOtherUserId,
        roles: ["PSYCHOLOGIST"],
        activeRole: "PSYCHOLOGIST",
        isActive: true,
        professionalId: psyOtherProfId,
        councilType: "CRP",
        councilNumber: crp2Num,
        councilActive: true,
      };

      secretaryActor = {
        userId: secretaryUserId,
        roles: ["SECRETARY"],
        activeRole: "SECRETARY",
        isActive: true,
        professionalId: null,
        councilType: null,
        councilNumber: null,
      };

      patientId = generateUuidV7();
      patientCpf = buildValidCpf(numericSeed);

      await db.insert(patients).values({
        id: patientId,
        cpf: patientCpf,
        fullName: "Maria Fernanda Oliveira Santos",
        socialName: "Fernanda Santos",
        birthDate: "1991-06-14",
        biologicalSex: "FEMALE",
        raceColor: "PARDA",
        phone: "73999112233",
        createdBy: secretaryUserId,
      });
    });
    await grantTestChartAccess(clinic.scope, doctorActor, patientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("provides all 5 authentic Brazilian pt-BR TCLE templates", () => {
    expect(TCLE_TEMPLATES).toHaveLength(5);
    const keys = TCLE_TEMPLATES.map((t) => t.key);
    expect(keys).toEqual([
      "ALERGOLOGIA_PRICK_TEST",
      "ALERGOLOGIA_IMUNOTERAPIA",
      "ULTRASSONOGRAFIA_EXAME",
      "CLINICA_GERAL_PROCEDIMENTO",
      "PSICOLOGIA_CONTRATO_SIGILO",
    ]);
    for (const template of TCLE_TEMPLATES) {
      expect(template.title.length).toBeGreaterThan(20);
      expect(template.bodyText.length).toBeGreaterThan(400);
    }
  });

  it("runs full TCLE lifecycle: create → public fetch → sign PNG → reject replay 410 → render branded PDF with embedded PNG", async () => {
    const prickTemplate = getTcleTemplate("ALERGOLOGIA_PRICK_TEST");

    // 1. Create consent term
    const created = await createConsentTerm(
      clinic.scope,
      doctorActor,
      {
        patientId,
        templateKey: prickTemplate.key,
        title: prickTemplate.title,
        bodyText: prickTemplate.bodyText,
      },
      staffMeta,
    );

    expect(created.token.length).toBeGreaterThanOrEqual(32);
    expect(created.path).toBe(`/termo/${created.token}`);
    expect(created.consent.status).toBe("PENDING");
    expect(created.consent.templateKey).toBe("ALERGOLOGIA_PRICK_TEST");

    // Verify only SHA-256 hash is stored in DB
    const [storedRow] = await databases.owner
      .select()
      .from(consentTerms)
      .where(eq(consentTerms.id, created.consent.id))
      .limit(1);
    expect(storedRow).toBeDefined();
    expect(storedRow?.tokenHash).toBe(hashConsentToken(created.token));
    expect(storedRow?.tokenHash).not.toBe(created.token);

    // Verify CONSENT_TERM_CREATED audit log
    const createdAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.consent.id),
          eq(auditLogs.action, "CONSENT_TERM_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(1);

    // Pending consent cannot export PDF yet (409)
    await expect(
      renderConsentTermPdf(clinic.scope, doctorActor, created.consent.id, staffMeta),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONSENT_TERM_NOT_SIGNED",
    });

    // 2. Public fetch returns safe metadata
    const publicMeta = await getPublicConsentByToken(created.token, databases.app);
    expect(publicMeta.id).toBe(created.consent.id);
    expect(publicMeta.clinicName).toBeTruthy();
    expect(publicMeta.title).toBe(prickTemplate.title);
    expect(publicMeta.bodyText).toBe(prickTemplate.bodyText);
    expect(publicMeta.patientDisplayName).toBe("Fernanda Santos");
    expect(publicMeta.professionalName).toBe("Dra. Renata Chang");
    expect(publicMeta.councilLabel).toContain("CRM-BA");

    // Unknown token returns 404
    await expect(
      getPublicConsentByToken("nonexistent-token-xyz", databases.app),
    ).rejects.toBeInstanceOf(ConsentTermNotFoundError);

    // Invalid PNG signature rejected (422)
    await expect(
      signPublicConsentByToken(
        created.token,
        {
          signerName: "Maria Fernanda Oliveira Santos",
          signerRole: "PATIENT",
          signatureDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          accepted: true,
        },
        publicPatientMeta,
        databases.app,
      ),
    ).rejects.toBeInstanceOf(ConsentSignatureInvalidError);

    // 3. Sign with valid minimal 1x1 PNG base64
    const signed = await signPublicConsentByToken(
      created.token,
      {
        signerName: "Maria Fernanda Oliveira Santos",
        signerRole: "PATIENT",
        signerCpf: patientCpf,
        signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        accepted: true,
      },
      publicPatientMeta,
      databases.app,
    );

    expect(signed.id).toBe(created.consent.id);
    expect(signed.status).toBe("SIGNED");
    expect(signed.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(signed.signedAt).toBeInstanceOf(Date);

    // Verify CONSENT_TERM_SIGNED audit event has actorId: null & actorRole: PATIENT_PUBLIC
    const signedAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.consent.id),
          eq(auditLogs.action, "CONSENT_TERM_SIGNED"),
        ),
      );
    expect(signedAudits).toHaveLength(1);
    expect(signedAudits[0]?.actorId).toBeNull();
    expect(signedAudits[0]?.actorRole).toBe("PATIENT_PUBLIC");
    expect(signedAudits[0]?.ipAddress).toBe("192.168.10.42");

    // 4. Replay rejected with 410 on both GET and POST sign
    await expect(getPublicConsentByToken(created.token, databases.app)).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_ALREADY_SIGNED",
    });

    await expect(
      signPublicConsentByToken(
        created.token,
        {
          signerName: "Replay Attacker",
          signerRole: "PATIENT",
          signatureDataUrl: VALID_1X1_PNG_DATA_URL,
          accepted: true,
        },
        publicPatientMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_ALREADY_SIGNED",
    });

    // 5. Render PDF with embedded PNG
    const renderedPdf = await renderConsentTermPdf(
      clinic.scope,
      doctorActor,
      created.consent.id,
      staffMeta,
    );

    expect(renderedPdf.mimeType).toBe("application/pdf");
    expect(renderedPdf.fileName).toMatch(/^tcle-[a-f0-9-]+\.pdf$/);
    const headerAscii = Buffer.from(renderedPdf.bytes.slice(0, 5)).toString("ascii");
    expect(headerAscii).toBe("%PDF-");

    // Verify PDF is structurally valid and has at least 1 page
    const loadedPdf = await PDFDocument.load(renderedPdf.bytes);
    expect(loadedPdf.getPageCount()).toBeGreaterThanOrEqual(1);

    // Verify CONSENT_TERM_EXPORTED audit log
    const exportedAudits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.consent.id),
          eq(auditLogs.action, "CONSENT_TERM_EXPORTED"),
        ),
      );
    expect(exportedAudits).toHaveLength(1);
    expect(exportedAudits[0]?.actorId).toBe(doctorActor.userId);
  });

  it("rejects expired consent tokens with 410", async () => {
    const usTemplate = getTcleTemplate("ULTRASSONOGRAFIA_EXAME");
    const created = await createConsentTerm(
      clinic.scope,
      doctorActor,
      {
        patientId,
        templateKey: usTemplate.key,
        title: usTemplate.title,
        bodyText: usTemplate.bodyText,
      },
      staffMeta,
    );

    // Force expiry into the past
    await databases.owner
      .update(consentTerms)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(consentTerms.id, created.consent.id));

    await expect(getPublicConsentByToken(created.token, databases.app)).rejects.toBeInstanceOf(
      ConsentTermGoneError,
    );
    await expect(getPublicConsentByToken(created.token, databases.app)).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_EXPIRED",
    });

    await expect(
      signPublicConsentByToken(
        created.token,
        {
          signerName: "Maria Fernanda",
          signerRole: "PATIENT",
          signatureDataUrl: VALID_1X1_PNG_DATA_URL,
          accepted: true,
        },
        publicPatientMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_EXPIRED",
    });

    // Pending/expired PDF export fails with 409
    await expect(
      renderConsentTermPdf(clinic.scope, doctorActor, created.consent.id, staffMeta),
    ).rejects.toBeInstanceOf(ConsentTermConflictError);
  });

  it("enforces strict CFP/CRP isolation on PSICOLOGIA_CONTRATO_SIGILO", async () => {
    const psyTemplate = getTcleTemplate("PSICOLOGIA_CONTRATO_SIGILO");

    // Doctor cannot create a psychology TCLE (403)
    await expect(
      createConsentTerm(
        clinic.scope,
        doctorActor,
        {
          patientId,
          templateKey: psyTemplate.key,
          title: psyTemplate.title,
          bodyText: psyTemplate.bodyText,
        },
        staffMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Owning psychologist with active CRP creates & patient signs
    const createdPsy = await createConsentTerm(
      clinic.scope,
      psychologistOwnerActor,
      {
        patientId,
        templateKey: psyTemplate.key,
        title: psyTemplate.title,
        bodyText: psyTemplate.bodyText,
      },
      staffMeta,
    );

    await signPublicConsentByToken(
      createdPsy.token,
      {
        signerName: "Fernanda Santos",
        signerRole: "PATIENT",
        signerCpf: patientCpf,
        signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        accepted: true,
      },
      publicPatientMeta,
      databases.app,
    );

    // Owning psychologist sees it in list and can export PDF
    const ownerList = await listPatientConsents(
      clinic.scope,
      psychologistOwnerActor,
      { patientId },
      staffMeta,
    );
    expect(ownerList.some((item) => item.id === createdPsy.consent.id)).toBe(true);

    const ownerPdf = await renderConsentTermPdf(
      clinic.scope,
      psychologistOwnerActor,
      createdPsy.consent.id,
      staffMeta,
    );
    expect(Buffer.from(ownerPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    // Doctor CANNOT see psychology TCLE in list and gets 403 on PDF export
    const doctorList = await listPatientConsents(
      clinic.scope,
      doctorActor,
      { patientId },
      staffMeta,
    );
    expect(doctorList.some((item) => item.id === createdPsy.consent.id)).toBe(false);
    expect(doctorList.some((item) => item.templateKey === "PSICOLOGIA_CONTRATO_SIGILO")).toBe(
      false,
    );

    await expect(
      renderConsentTermPdf(clinic.scope, doctorActor, createdPsy.consent.id, staffMeta),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Another psychologist CANNOT see or export owning psychologist's TCLE
    const otherPsyList = await listPatientConsents(
      clinic.scope,
      psychologistOtherActor,
      { patientId },
      staffMeta,
    );
    expect(otherPsyList.some((item) => item.id === createdPsy.consent.id)).toBe(false);

    await expect(
      renderConsentTermPdf(clinic.scope, psychologistOtherActor, createdPsy.consent.id, staffMeta),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("denies SECRETARY with 403 on list, create, and PDF export and records ACCESS_DENIED", async () => {
    const clinicTemplate = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");

    await expect(
      listPatientConsents(clinic.scope, secretaryActor, { patientId }, staffMeta),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      createConsentTerm(
        clinic.scope,
        secretaryActor,
        {
          patientId,
          templateKey: clinicTemplate.key,
          title: clinicTemplate.title,
          bodyText: clinicTemplate.bodyText,
        },
        staffMeta,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      renderConsentTermPdf(clinic.scope, secretaryActor, generateUuidV7(), staffMeta),
    ).rejects.toMatchObject({ statusCode: 403 });

    const deniedLogs = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, secretaryActor.userId),
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.resourceType, "consent_term"),
        ),
      );
    expect(deniedLogs.length).toBeGreaterThanOrEqual(3);
  });
});
