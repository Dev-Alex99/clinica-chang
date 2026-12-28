import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogs,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  encounters,
  observations,
  patientAllergies,
  patientConditions,
  patientMedications,
  patients,
  psychologyRecords,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { encryptPsychologyPayload } from "@/lib/psychology/crypto";
import { adminActor, doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { PatientNotFoundError } from "./patient-service";
import {
  exportPatientIntegralProntuarioJson,
  PRONTUARIO_JSON_SCHEMA_VERSION,
} from "./prontuario-export-json";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prontuario-export-json",
};

describe("LGPD Structured JSON Portability Export (ticket 5)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;

  let doctor: AuthActor;
  let otherDoctorWithoutEncounter: AuthActor;
  let admin: AuthActor;
  let secretary: AuthActor;
  let psychologist: AuthActor;

  let patientId: string;
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-8).toUpperCase();
  const signedSoapSentinel = "SIGNED-SOAP-JSON-PORTABILITY";
  const addendumSentinel = "SIGNED-ADDENDUM-JSON-PORTABILITY";
  const draftSoapSentinel = "DRAFT-SOAP-MUST-NOT-LEAK-JSON";
  const psychologySecret = "PSYCHOLOGY-SECRET-MUST-NOT-LEAK-JSON";
  const medicalDocCode = `CC-JM-${runSuffix}`;
  const psychDocCode = `CC-JP-${runSuffix}`;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);

    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const doc = await clinic.fixtures.professional({ councilType: "CRM" });
    doctor = doctorActor(doc);
    const otherDoc = await clinic.fixtures.professional({ councilType: "CRM" });
    otherDoctorWithoutEncounter = doctorActor(otherDoc);
    const psy = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologist = psychologistActor(psy);

    patientId = await clinic.fixtures.patient();
    await clinic.scope.run((tx) =>
      tx
        .update(patients)
        .set({ fullName: "Paciente Portabilidade JSON" })
        .where(eq(patients.id, patientId)),
    );
    const specialtyId = await clinic.fixtures.specialty();
    const roomId = await clinic.fixtures.room();

    await clinic.scope.run(async (tx) => {
      await tx.insert(patientAllergies).values({
        patientId,
        substance: "Amoxicilina",
        category: "MEDICATION",
        severity: "MODERATE",
        status: "ACTIVE",
        reaction: "Urticária",
        recordedBy: doc.professionalId,
      });

      await tx.insert(patientConditions).values({
        patientId,
        description: "Rinite alérgica",
        clinicalStatus: "ACTIVE",
        recordedBy: doc.professionalId,
      });

      await tx.insert(patientMedications).values({
        patientId,
        medicationName: "Budesonida nasal 64mcg",
        dosage: "2 jatos",
        frequency: "12/12h",
        isActive: true,
        isContinuous: true,
        recordedByProfessionalId: doc.professionalId,
      });

      const signedEncounterId = generateUuidV7();
      const draftEncounterId = generateUuidV7();
      const psyEncounterId = generateUuidV7();

      await tx.insert(encounters).values([
        {
          id: signedEncounterId,
          patientId,
          professionalId: doc.professionalId,
          specialtyId,
          roomId,
          queueNumber: "J01",
          checkedInBy: secretary.userId,
          status: "FINISHED",
        },
        {
          id: draftEncounterId,
          patientId,
          professionalId: doc.professionalId,
          specialtyId,
          roomId,
          queueNumber: "J02",
          checkedInBy: secretary.userId,
          status: "IN_PROGRESS",
        },
        {
          id: psyEncounterId,
          patientId,
          professionalId: psy.professionalId,
          specialtyId,
          roomId,
          queueNumber: "P02",
          checkedInBy: secretary.userId,
          status: "FINISHED",
        },
      ]);

      const signedRecordId = generateUuidV7();
      await tx.insert(clinicalRecords).values([
        {
          id: signedRecordId,
          encounterId: signedEncounterId,
          patientId,
          professionalId: doc.professionalId,
          specialtyId,
          subjective: signedSoapSentinel,
          assessment: "Rinite controlada",
          schemaVersion: "general-v1",
          specialtyPayload: { schemaVersion: 1 },
          status: "SIGNED",
          signedAt: new Date(),
          contentHash: "c".repeat(64),
        },
        {
          encounterId: draftEncounterId,
          patientId,
          professionalId: doc.professionalId,
          specialtyId,
          subjective: draftSoapSentinel,
          schemaVersion: "general-v1",
          specialtyPayload: { schemaVersion: 1 },
          status: "DRAFT",
        },
      ]);

      await tx.insert(clinicalRecordAddendums).values({
        clinicalRecordId: signedRecordId,
        authorProfessionalId: doc.professionalId,
        reason: "Complemento",
        content: addendumSentinel,
        contentHash: "e".repeat(64),
      });

      await tx.insert(observations).values({
        patientId,
        encounterId: signedEncounterId,
        clinicalRecordId: signedRecordId,
        code: "WEIGHT",
        value: 72.5,
        unit: "kg",
        measuredAt: new Date(),
        source: "CONSULTATION",
        recordedByUserId: doc.userId,
      });

      await tx.insert(clinicalDocuments).values([
        {
          encounterId: signedEncounterId,
          patientId,
          professionalId: doc.professionalId,
          documentType: "PRESCRIPTION",
          verificationCode: medicalDocCode,
          payload: { schemaVersion: 1, title: "Receituário Médico" },
        },
        {
          encounterId: psyEncounterId,
          patientId,
          professionalId: psy.professionalId,
          documentType: "PSYCHOLOGY_DECLARATION",
          verificationCode: psychDocCode,
          payload: { schemaVersion: 1, title: "Declaração Psicológica" },
        },
      ]);
    });

    const psyEncounterRows = await clinic.scope.run((tx) =>
      tx
        .select({ id: encounters.id })
        .from(encounters)
        .where(and(eq(encounters.patientId, patientId), eq(encounters.queueNumber, "P02")))
        .limit(1),
    );
    const psyEncounterId = psyEncounterRows[0]?.id;
    if (psyEncounterId === undefined) {
      throw new Error("Missing psychology encounter fixture");
    }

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
      contentHash: "d".repeat(64),
    });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("exports structured JSON (schemaVersion 1.0) with medical data, observations, zero psychology/draft leaks, and format=json audit", async () => {
    const result = await exportPatientIntegralProntuarioJson(
      clinic.scope,
      doctor,
      patientId,
      CLIENT_META,
    );

    expect(result.filename).toMatch(/^prontuario-integral-[a-f0-9]{8}-\d{8}\.json$/);
    expect(result.payload.schemaVersion).toBe(PRONTUARIO_JSON_SCHEMA_VERSION);
    expect(result.payload.legalBasis).toBe("LGPD_ART_18_V_PORTABILITY");
    expect(result.payload.patient.fullName).toBe("Paciente Portabilidade JSON");
    expect(result.payload.allergies.map((a) => a.substance)).toContain("Amoxicilina");
    expect(result.payload.conditions.map((c) => c.description)).toContain("Rinite alérgica");
    expect(result.payload.medications.map((m) => m.medicationName)).toContain(
      "Budesonida nasal 64mcg",
    );
    expect(result.payload.encounters).toHaveLength(1);
    expect(result.payload.encounters[0]?.soap.subjective).toBe(signedSoapSentinel);
    expect(result.payload.encounters[0]?.addendums[0]?.content).toBe(addendumSentinel);
    expect(
      result.payload.observations.some((obs) => obs.code === "WEIGHT" && obs.value === 72.5),
    ).toBe(true);
    expect(result.payload.documents.map((d) => d.verificationCode)).toEqual([medicalDocCode]);

    // Strict exclusions: no drafts, no psychology records, no PSYCHOLOGY_DECLARATION
    expect(result.jsonString).not.toContain(draftSoapSentinel);
    expect(result.jsonString).not.toContain(psychologySecret);
    expect(result.jsonString).not.toContain(psychDocCode);
    expect(result.jsonString).not.toContain("PSYCHOLOGY_DECLARATION");

    const audits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "PATIENT_RECORD_EXPORTED")),
        ),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({
      format: "json",
      exportFormat: "JSON",
      schemaVersion: "1.0",
      excludedPsychologyRecords: true,
      observationsCount: 1,
      signedRecordsCount: 1,
      documentsCount: 1,
    });
  });

  it("denies ADMIN-only, SECRETARY, PSYCHOLOGIST-only with 403 and enforces openPatientChart for doctors", async () => {
    for (const deniedActor of [admin, secretary, psychologist]) {
      await expect(
        exportPatientIntegralProntuarioJson(clinic.scope, deniedActor, patientId, CLIENT_META),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    // Active-CRM doctor without today's encounter or chart grant gets CHART_ACCESS_REASON_REQUIRED
    await expect(
      exportPatientIntegralProntuarioJson(
        clinic.scope,
        otherDoctorWithoutEncounter,
        patientId,
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ChartAccessReasonRequiredError);

    // Foreign clinic patient returns 404
    const foreignPatientId = await otherClinic.fixtures.patient();
    await expect(
      exportPatientIntegralProntuarioJson(clinic.scope, doctor, foreignPatientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
  });
});
