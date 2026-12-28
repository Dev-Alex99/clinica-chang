import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogs,
  clinicalRecords,
  clinics,
  encounters,
  patientAllergies,
  patientPrivacyRecords,
  patients,
  psychologyRecords,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { encryptPsychologyPayload } from "@/lib/psychology/crypto";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { adminActor, doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { exportPatientPrivacyDeclarationPdf } from "./art19-declaration-pdf";
import { PRIVACY_TEXT_VERSION } from "./privacy-record-kinds";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "10.3.4.5",
  userAgent: "vitest-art19-declaration",
};

describe("LGPD Art. 19 II Complete Declaration PDF (ticket 5)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let admin: AuthActor;
  let doctor: AuthActor;
  let inactiveCrmDoctor: AuthActor;
  let secretary: AuthActor;
  let psychologist: AuthActor;

  const clinicalSoapSecret = "CLINICAL-SOAP-SECRET-NEVER-IN-ART19";
  const allergySecret = "ALLERGY-PENICILINA-NEVER-IN-ART19";
  const psychologySecret = "PSYCHOLOGY-SESSION-SECRET-NEVER-IN-ART19";

  let patientId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);

    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const doc = await clinic.fixtures.professional({ councilType: "CRM" });
    doctor = doctorActor(doc);
    inactiveCrmDoctor = { ...doctor, councilActive: false };
    const psy = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologist = psychologistActor(psy);

    // Configure DPO details on the clinic
    await clinic.scope.run((tx) =>
      tx
        .update(clinics)
        .set({
          dpoName: "Dra. Sofia Encarregada",
          dpoEmail: "dpo@clinicachang.test",
          dpoPhone: "(73) 99999-0000",
        })
        .where(eq(clinics.id, clinic.clinicId)),
    );

    patientId = await clinic.fixtures.patient();
    await clinic.scope.run((tx) =>
      tx
        .update(patients)
        .set({ fullName: "Helena Titular Artigo 19" })
        .where(eq(patients.id, patientId)),
    );
    const specialtyId = await clinic.fixtures.specialty();
    const roomId = await clinic.fixtures.room();

    // Plant privacy records, clinical records, allergy, and psychology records
    await clinic.scope.run(async (tx) => {
      await tx.insert(patientPrivacyRecords).values([
        {
          patientId,
          subject: "PRIVACY_NOTICE",
          action: "ACKNOWLEDGED",
          textVersion: PRIVACY_TEXT_VERSION,
          channel: "RECEPTION",
          declarant: "PATIENT",
          recordedByUserId: secretary.userId,
        },
        {
          patientId,
          subject: "REMINDERS",
          action: "GRANTED",
          textVersion: PRIVACY_TEXT_VERSION,
          channel: "RECEPTION",
          declarant: "PATIENT",
          recordedByUserId: secretary.userId,
        },
      ]);

      await tx.insert(patientAllergies).values({
        patientId,
        substance: allergySecret,
        category: "MEDICATION",
        severity: "SEVERE",
        status: "ACTIVE",
        recordedBy: doc.professionalId,
      });

      const encounterId = generateUuidV7();
      await tx.insert(encounters).values({
        id: encounterId,
        patientId,
        professionalId: doc.professionalId,
        specialtyId,
        roomId,
        queueNumber: "A01",
        checkedInBy: secretary.userId,
        status: "FINISHED",
      });

      await tx.insert(clinicalRecords).values({
        encounterId,
        patientId,
        professionalId: doc.professionalId,
        specialtyId,
        subjective: clinicalSoapSecret,
        schemaVersion: "general-v1",
        specialtyPayload: { schemaVersion: 1 },
        status: "SIGNED",
        signedAt: new Date(),
        contentHash: "a".repeat(64),
      });
    });

    const psyEncounterId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(encounters).values({
        id: psyEncounterId,
        patientId,
        professionalId: psy.professionalId,
        specialtyId,
        roomId,
        queueNumber: "P01",
        checkedInBy: secretary.userId,
        status: "FINISHED",
      }),
    );

    const encrypted = encryptPsychologyPayload(
      JSON.stringify({ schemaVersion: 1, sessionEvolution: psychologySecret }),
    );
    await databases.owner.insert(psychologyRecords).values({
      clinicId: clinic.clinicId,
      encounterId: psyEncounterId,
      patientId,
      psychologistId: psy.professionalId,
      encryptedPayload: encrypted.ciphertext,
      encryptionIv: encrypted.iv,
      encryptionAuthTag: encrypted.authTag,
      encryptionKeyId: encrypted.keyId,
      status: "SIGNED",
      signedAt: new Date(),
      contentHash: "b".repeat(64),
    });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("allows ADMIN and active-CRM DOCTOR to export Art. 19 II PDF with zero clinical or psychology leaks", async () => {
    for (const actor of [admin, doctor]) {
      const result = await exportPatientPrivacyDeclarationPdf(
        clinic.scope,
        actor,
        patientId,
        CLIENT_META,
      );

      expect(result.filename).toMatch(/^declaracao-privacidade-art19-[a-f0-9]{8}-\d{8}\.pdf$/);
      expect(Buffer.from(result.pdfBytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

      const text = await extractPdfRawStreamText(result.pdfBytes);
      expect(text).toContain("Helena Titular Artigo 19");
      expect(text).toContain("Dra. Sofia Encarregada");
      expect(text).toContain("dpo@clinicachang.test");
      expect(text).toContain("Lembretes e avisos");
      expect(text).toContain("CFP");

      // ZERO clinical/medical/psychology content in Art. 19 II administrative declaration
      expect(text).not.toContain(clinicalSoapSecret);
      expect(text).not.toContain(allergySecret);
      expect(text).not.toContain(psychologySecret);
    }

    const audits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, patientId),
            eq(auditLogs.action, "PATIENT_PRIVACY_DECLARATION_EXPORTED"),
          ),
        ),
    );
    expect(audits).toHaveLength(2);
    expect(audits[0]?.metadata).toMatchObject({
      legalBasis: "LGPD_ART_19_II",
      excludedClinicalContent: true,
      excludedPsychologyRecords: true,
    });
  });

  it("denies SECRETARY, PSYCHOLOGIST-only, and inactive-CRM DOCTOR with 403 and audits ACCESS_DENIED", async () => {
    for (const deniedActor of [secretary, psychologist, inactiveCrmDoctor]) {
      await expect(
        exportPatientPrivacyDeclarationPdf(clinic.scope, deniedActor, patientId, CLIENT_META),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    const deniedAudits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, patientId),
            eq(auditLogs.action, "ACCESS_DENIED"),
            eq(auditLogs.resourceType, "patient_privacy_declaration"),
          ),
        ),
    );
    expect(deniedAudits).toHaveLength(3);
  });

  it("answers another clinic's patient with 404", async () => {
    const foreignPatientId = await otherClinic.fixtures.patient();
    await expect(
      exportPatientPrivacyDeclarationPdf(clinic.scope, admin, foreignPatientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
  });
});
