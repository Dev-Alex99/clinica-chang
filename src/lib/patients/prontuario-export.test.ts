import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  attachments,
  auditLogs,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  encounters,
  examOrders,
  patientAllergies,
  patientConditions,
  patientMedications,
  patients,
  professionals,
  psychologyRecords,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { PatientNotFoundError } from "./patient-service";
import { exportPatientIntegralProntuarioPdf } from "./prontuario-export";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describe("LGPD Integral Medical Record PDF Export integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let doctorOfOtherClinic: AuthActor;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminOnlyActor: AuthActor;

  let patientId: string;
  const patientName = `Paciente Exportacao ${runSuffix}`;
  const signedSoapSentinel = `SIGNED-SOAP-EVOLUCAO-${runSuffix}`;
  const addendumSentinel = `ADDENDUM-COMPLEMENTO-${runSuffix}`;
  const specialtyFormSentinel = `EXAME-FISICO-ESTRUTURADO-${runSuffix}`;
  const recordImageSentinel = `usg-figado-${runSuffix}.jpg`;
  const draftSoapSentinel = `DRAFT-NOT-SIGNED-SECRET-${runSuffix}`;
  const allergySentinel = `DIPIRONA-ALERGIA-${runSuffix}`;
  const conditionSentinel = `ASMA-PERSISTENTE-${runSuffix}`;
  const medicationSentinel = `BUDESONIDA-200MCG-${runSuffix}`;
  const examSentinel = `HEMOGRAMA-COMPLETO-${runSuffix}`;
  const examResultSentinel = `EOSINOFILIA-LEVE-${runSuffix}`;
  const medicalDocCode = `CC-MED-${runSuffix.slice(0, 8).toUpperCase()}`;
  const psychDocCode = `CC-PSY-${runSuffix.slice(0, 8).toUpperCase()}`;
  const psychologySecretSentinel = `SIGILO-PSICOLOGICO-CONFIDENCIAL-${runSuffix}`;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-prontuario-export",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    const otherDoctor = await otherClinic.fixtures.professional({ councilType: "CRM" });
    doctorOfOtherClinic = {
      userId: otherDoctor.userId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: otherDoctor.professionalId,
      councilType: "CRM",
      councilNumber: "TESTE-123",
      councilActive: true,
    };

    // The whole fixture graph is written as the app role inside the clinic's scope.
    await clinic.scope.run(async (db) => {
      const doctorUserId = generateUuidV7();
      const doctorProfId = generateUuidV7();
      const psychUserId = generateUuidV7();
      const psychProfId = generateUuidV7();
      const secretaryUserId = generateUuidV7();
      const adminUserId = generateUuidV7();

      await db.insert(users).values([
        {
          id: doctorUserId,
          email: `export.doctor.${runSuffix}@clinicachang.test`,
          passwordHash: "hash",
          fullName: `Dra. Medica Export ${runSuffix}`,
        },
        {
          id: psychUserId,
          email: `export.psych.${runSuffix}@clinicachang.test`,
          passwordHash: "hash",
          fullName: `Psic. Sigilo Export ${runSuffix}`,
        },
        {
          id: secretaryUserId,
          email: `export.secretary.${runSuffix}@clinicachang.test`,
          passwordHash: "hash",
          fullName: `Recepcao Export ${runSuffix}`,
        },
        {
          id: adminUserId,
          email: `export.admin.${runSuffix}@clinicachang.test`,
          passwordHash: "hash",
          fullName: `Admin Export ${runSuffix}`,
        },
      ]);

      await db.insert(professionals).values([
        {
          id: doctorProfId,
          userId: doctorUserId,
          councilType: "CRM",
          councilNumber: `EX${runSuffix.slice(-6)}`,
          councilUf: "BA",
          rqeNumber: "12345",
          cboCode: "225125",
          signatureTitlePt: "Médica — Alergologia e Imunologia",
        },
        {
          id: psychProfId,
          userId: psychUserId,
          councilType: "CRP",
          councilNumber: `03/${runSuffix.slice(-6)}`,
          councilUf: "BA",
          cboCode: "251510",
          signatureTitlePt: "Psicóloga Clínica",
        },
      ]);

      doctorActor = {
        userId: doctorUserId,
        roles: ["DOCTOR"],
        activeRole: "DOCTOR",
        isActive: true,
        professionalId: doctorProfId,
        councilType: "CRM",
        councilNumber: `EX${runSuffix.slice(-6)}`,
        councilActive: true,
      };

      psychologistActor = {
        userId: psychUserId,
        roles: ["PSYCHOLOGIST"],
        activeRole: "PSYCHOLOGIST",
        isActive: true,
        professionalId: psychProfId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-6)}`,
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

      adminOnlyActor = {
        userId: adminUserId,
        roles: ["ADMIN"],
        activeRole: "ADMIN",
        isActive: true,
        professionalId: null,
        councilType: null,
        councilNumber: null,
      };

      const medSpecialtyId = generateUuidV7();
      const psychSpecialtyId = generateUuidV7();
      const roomId = generateUuidV7();

      await db.insert(specialties).values([
        {
          id: medSpecialtyId,
          code: `ALERG_${runSuffix}`,
          namePt: "Alergologia e Imunologia",
          recordDomain: "MEDICAL",
        },
        {
          id: psychSpecialtyId,
          code: `PSICO_${runSuffix}`,
          namePt: "Psicologia Clínica",
          recordDomain: "PSYCHOLOGY",
          payloadSchemaKey: "psychology_v1",
        },
      ]);

      await db.insert(rooms).values({
        id: roomId,
        code: `R${runSuffix.slice(-6)}`,
        namePt: "Consultório Export",
        roomType: "GENERAL",
      });

      patientId = generateUuidV7();
      await db.insert(patients).values({
        id: patientId,
        fullName: patientName,
        birthDate: "1990-05-15",
        biologicalSex: "FEMALE",
        phone: "71999990000",
        addressStreet: "Av. Tancredo Neves",
        addressNumber: "1000",
        addressCity: "Salvador",
        addressUf: "BA",
        createdBy: secretaryUserId,
      });

      await db.insert(patientAllergies).values({
        id: generateUuidV7(),
        patientId,
        category: "MEDICATION",
        substance: allergySentinel,
        reaction: "Urticária aguda",
        severity: "SEVERE",
        status: "ACTIVE",
        recordedBy: doctorProfId,
      });

      await db.insert(patientConditions).values({
        id: generateUuidV7(),
        patientId,
        description: conditionSentinel,
        clinicalStatus: "ACTIVE",
        onsetDate: "2020-01-10",
        recordedBy: doctorProfId,
      });

      await db.insert(patientMedications).values({
        id: generateUuidV7(),
        patientId,
        medicationName: medicationSentinel,
        dosage: "200 mcg",
        frequency: "12/12h",
        route: "Inalatória",
        isContinuous: true,
        isActive: true,
        recordedByProfessionalId: doctorProfId,
      });

      const signedEncounterId = generateUuidV7();
      const draftEncounterId = generateUuidV7();
      const psychEncounterId = generateUuidV7();

      await db.insert(encounters).values([
        {
          id: signedEncounterId,
          patientId,
          professionalId: doctorProfId,
          specialtyId: medSpecialtyId,
          roomId,
          queueNumber: "A01",
          status: "FINISHED",
          checkedInBy: secretaryUserId,
        },
        {
          id: draftEncounterId,
          patientId,
          professionalId: doctorProfId,
          specialtyId: medSpecialtyId,
          roomId,
          queueNumber: "A02",
          status: "IN_PROGRESS",
          checkedInBy: secretaryUserId,
        },
        {
          id: psychEncounterId,
          patientId,
          professionalId: psychProfId,
          specialtyId: psychSpecialtyId,
          roomId,
          queueNumber: "P01",
          status: "FINISHED",
          checkedInBy: secretaryUserId,
        },
      ]);

      const signedRecordId = generateUuidV7();
      await db.insert(clinicalRecords).values([
        {
          id: signedRecordId,
          encounterId: signedEncounterId,
          patientId,
          professionalId: doctorProfId,
          specialtyId: medSpecialtyId,
          subjective: signedSoapSentinel,
          objective: "Ausculta pulmonar limpa.",
          assessment: "Quadro controlado.",
          plan: "Manter corticosteroide inalatório.",
          vitalSigns: { systolicBpMmHg: 120, diastolicBpMmHg: 80, heartRateBpm: 72 },
          schemaVersion: "general_medicine.v1",
          specialtyPayload: {
            specialty: "CLINICA_GERAL",
            schemaVersion: 1,
            physicalExam: specialtyFormSentinel,
          },
          status: "SIGNED",
          signedAt: new Date(),
          contentHash: sha256Hex(signedSoapSentinel),
        },
        {
          id: generateUuidV7(),
          encounterId: draftEncounterId,
          patientId,
          professionalId: doctorProfId,
          specialtyId: medSpecialtyId,
          subjective: draftSoapSentinel,
          schemaVersion: "general_medicine.v1",
          specialtyPayload: { schemaVersion: 1 },
          status: "DRAFT",
        },
      ]);

      // A photo attached to the signed record before report images existed (spec 04, D8).
      await db.insert(attachments).values({
        id: generateUuidV7(),
        patientId,
        encounterId: signedEncounterId,
        clinicalRecordId: signedRecordId,
        category: "ULTRASOUND_IMAGE",
        fileName: recordImageSentinel,
        mimeType: "image/jpeg",
        sizeBytes: 2048,
        storageBucket: "test-bucket",
        storageKey: `${clinic.clinicId}/ultrasound_image/${generateUuidV7()}.jpg`,
        sha256Checksum: "0".repeat(64),
        uploadedBy: doctorUserId,
      });

      await db.insert(clinicalRecordAddendums).values({
        id: generateUuidV7(),
        clinicalRecordId: signedRecordId,
        authorProfessionalId: doctorProfId,
        reason: "Complementação de conduta",
        content: addendumSentinel,
        contentHash: sha256Hex(addendumSentinel),
      });

      await db.insert(examOrders).values({
        id: generateUuidV7(),
        patientId,
        encounterId: signedEncounterId,
        requestedByProfessionalId: doctorProfId,
        examName: examSentinel,
        examCategory: "Laboratorial",
        clinicalIndication: "Avaliação de eosinofilia",
        status: "REVIEWED",
        resultSummary: examResultSentinel,
        resultClassification: "ABNORMAL",
        resultDate: "2026-10-15",
        recordedByUserId: doctorUserId,
        reviewedByProfessionalId: doctorProfId,
        reviewedAt: new Date(),
      });

      await db.insert(clinicalDocuments).values([
        {
          id: generateUuidV7(),
          encounterId: signedEncounterId,
          patientId,
          professionalId: doctorProfId,
          documentType: "PRESCRIPTION",
          payload: { schemaVersion: 1, title: "Receituário Alergologia", body: "Uso contínuo" },
          verificationCode: medicalDocCode,
        },
        {
          id: generateUuidV7(),
          encounterId: psychEncounterId,
          patientId,
          professionalId: psychProfId,
          documentType: "PSYCHOLOGY_DECLARATION",
          payload: {
            schemaVersion: 1,
            title: `Declaração Sigilosa ${psychologySecretSentinel}`,
            body: "Comparecimento",
          },
          verificationCode: psychDocCode,
        },
      ]);

      // Insert a segregated psychology_records row with a distinct sentinel, as its psychologist (RLS)
      await db.execute(sql`SELECT set_config('app.psychologist_id', ${psychProfId}, true)`);
      await db.insert(psychologyRecords).values({
        id: generateUuidV7(),
        encounterId: psychEncounterId,
        patientId,
        psychologistId: psychProfId,
        sessionNumber: 1,
        encryptedPayload: Buffer.from(psychologySecretSentinel, "utf8"),
        encryptionIv: randomBytes(12),
        encryptionAuthTag: randomBytes(16),
        encryptionKeyId: "test-key-v1",
        multidisciplinarySummary: psychologySecretSentinel,
        status: "SIGNED",
        signedAt: new Date(),
        contentHash: sha256Hex(psychologySecretSentinel),
      });
    });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("allows active-CRM DOCTOR to export valid PDF, persists PATIENT_RECORD_EXPORTED audit log, and excludes psychology_records", async () => {
    const result = await exportPatientIntegralProntuarioPdf(
      clinic.scope,
      doctorActor,
      patientId,
      clientMeta,
    );

    expect(result.filename).toMatch(/^prontuario-integral-[a-f0-9-]+-\d{8}\.pdf$/);
    expect(result.pdfBytes.byteLength).toBeGreaterThan(1000);

    // Verify valid PDF binary signature `%PDF-`
    const headerSig = Buffer.from(result.pdfBytes.slice(0, 5)).toString("ascii");
    expect(headerSig).toBe("%PDF-");

    // Verify decompressed PDF content includes medical data and NEVER psychology data or drafts
    const extracted = await extractPdfRawStreamText(result.pdfBytes);
    expect(extracted).toContain(patientName);
    expect(extracted).toContain(allergySentinel);
    expect(extracted).toContain(conditionSentinel);
    expect(extracted).toContain(medicationSentinel);
    expect(extracted).toContain(signedSoapSentinel);
    expect(extracted).toContain(addendumSentinel);
    // The structured form of a signed record, and its files, are part of the record (P1).
    expect(extracted).toContain(specialtyFormSentinel);
    expect(extracted).toContain(recordImageSentinel);
    expect(extracted).toContain(examSentinel);
    expect(extracted).toContain(examResultSentinel);
    expect(extracted).toContain(medicalDocCode);

    // CFP Res. 01/2009 strict isolation: psychology records & declarations MUST NEVER appear
    expect(extracted).not.toContain(psychologySecretSentinel);
    expect(extracted).not.toContain(psychDocCode);

    // Draft clinical records MUST NOT appear in signed integral export
    expect(extracted).not.toContain(draftSoapSentinel);

    // Verify fail-closed PATIENT_RECORD_EXPORTED audit log
    const auditRows = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "PATIENT_RECORD_EXPORTED"),
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.actorId, doctorActor.userId),
        ),
      );

    expect(auditRows.length).toBeGreaterThanOrEqual(1);
    const latestAudit = auditRows[auditRows.length - 1];
    expect(latestAudit?.resourceType).toBe("patient_integral_record");
    expect(latestAudit?.metadata).toMatchObject({
      exportFormat: "PDF",
      excludedPsychologyRecords: true,
      signedRecordsCount: 1,
      addendumsCount: 1,
      allergiesCount: 1,
      conditionsCount: 1,
      medicationsCount: 1,
      examOrdersCount: 1,
      documentsCount: 1,
    });
  });

  it("denies SECRETARY with 403 AuthorizationError and records ACCESS_DENIED audit log", async () => {
    await expect(
      exportPatientIntegralProntuarioPdf(clinic.scope, secretaryActor, patientId, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const deniedLogs = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.actorId, secretaryActor.userId),
          eq(auditLogs.patientId, patientId),
        ),
      );
    expect(deniedLogs.length).toBeGreaterThanOrEqual(1);
  });

  it("denies ADMIN-only with 403 AuthorizationError and records ACCESS_DENIED audit log", async () => {
    await expect(
      exportPatientIntegralProntuarioPdf(clinic.scope, adminOnlyActor, patientId, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const deniedLogs = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.actorId, adminOnlyActor.userId),
          eq(auditLogs.patientId, patientId),
        ),
      );
    expect(deniedLogs.length).toBeGreaterThanOrEqual(1);
  });

  it("denies PSYCHOLOGIST (without DOCTOR) with 403 AuthorizationError and records ACCESS_DENIED audit log", async () => {
    await expect(
      exportPatientIntegralProntuarioPdf(clinic.scope, psychologistActor, patientId, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const deniedLogs = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.actorId, psychologistActor.userId),
          eq(auditLogs.patientId, patientId),
        ),
      );
    expect(deniedLogs.length).toBeGreaterThanOrEqual(1);
  });

  it("answers NotFound when a doctor of another clinic exports this clinic's patient, and audits no export", async () => {
    await expect(
      exportPatientIntegralProntuarioPdf(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const exports = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "PATIENT_RECORD_EXPORTED"),
          eq(auditLogs.actorId, doctorOfOtherClinic.userId),
        ),
      );
    expect(exports).toEqual([]);
  });
});
