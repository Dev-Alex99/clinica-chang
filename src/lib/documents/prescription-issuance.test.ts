import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicalDocuments,
  encounters,
  patientAllergyReports,
  patientOnboardingLinks,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createPatientAllergy } from "@/lib/clinical/clinical-service";
import { createPatientMedication } from "@/lib/clinical/medications-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { createClinicalDocument, listClinicalDocuments } from "./document-service";
import type { CreateClinicalDocumentInput } from "./document-service";
import { PrescriptionSafetyAckRequiredError } from "./prescription-issuance-policy";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prescription-issuance",
};

const AMOXICILLIN = "Amoxicilina 500 mg (cápsula)";
const JUSTIFICATION = "Dessensibilização realizada; benefício supera o risco.";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function issueRejection(issue: Promise<unknown>): Promise<PrescriptionSafetyAckRequiredError> {
  const error: unknown = await issue.then(
    () => null,
    (rejection: unknown) => rejection,
  );
  if (!(error instanceof PrescriptionSafetyAckRequiredError)) {
    throw new Error("Expected the prescription to be rejected with PRESCRIPTION_SAFETY_ACK_REQUIRED");
  }
  return error;
}

describe("prescription issuance safety (server-side)", () => {
  let pool: Pool;
  let db: AppDatabase;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let doctorActor: AuthActor;
  let doctorProfId: string;
  let secretaryUserId: string;
  let specialtyId: string;
  let roomId: string;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-rx-safety-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");

    const doctorUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();
    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `rx-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Dra. Helena Chang",
        isActive: true,
      },
      {
        id: secretaryUserId,
        email: `rx-sec-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Secretária Teste",
        isActive: true,
      },
    ]);

    specialtyId = generateUuidV7();
    await db.insert(specialties).values({
      id: specialtyId,
      code: `CG_RX_${runSuffix}`,
      namePt: "Clínica Geral Teste",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `RX-${runSuffix.slice(0, 6)}`,
      namePt: "Consultório Teste",
      roomType: "GENERAL",
      isActive: true,
    });

    doctorProfId = generateUuidV7();
    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `88${runSuffix.slice(0, 5)}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: "Médica — Clínica Geral",
      isActive: true,
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `88${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await pool.end();
  });

  async function newPatientInConsultation(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: "Paciente Receita Teste",
      birthDate: "1985-03-02",
      biologicalSex: "FEMALE",
      phone: "71999990002",
      createdBy: secretaryUserId,
    });
    const encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId,
      roomId,
      queueNumber: `R-${generateUuidV7().slice(-4)}`,
      priorityLevel: "NORMAL",
      status: "IN_PROGRESS",
      checkedInBy: secretaryUserId,
    });
    return { patientId, encounterId };
  }

  async function recordAllergy(patientId: string, substance: string): Promise<void> {
    await createPatientAllergy(
      doctorActor,
      patientId,
      { category: "MEDICATION", substance, severity: "SEVERE" },
      CLIENT_META,
      db,
    );
  }

  async function recordContinuousMedication(patientId: string, medicationName: string): Promise<void> {
    await createPatientMedication(doctorActor, patientId, { medicationName }, CLIENT_META, db);
  }

  function prescribe(
    target: { patientId: string; encounterId: string },
    medications: readonly string[],
    extra: Partial<CreateClinicalDocumentInput> = {},
  ): Promise<schema.ClinicalDocument> {
    return createClinicalDocument(
      doctorActor,
      {
        encounterId: target.encounterId,
        patientId: target.patientId,
        documentType: "PRESCRIPTION",
        items: medications.map((medication) => ({ medication, frequency: "8/8h" })),
        ...extra,
      },
      CLIENT_META,
      documentStore,
      db,
    );
  }

  async function documentsOf(encounterId: string): Promise<readonly { id: string }[]> {
    return db
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
  }

  it("rejects amoxicillin for a penicillin-allergic patient with 422 and the current alerts, then issues it with an audited override", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");

    const rejection = await issueRejection(prescribe(target, [AMOXICILLIN]));

    expect(rejection.statusCode).toBe(422);
    expect(rejection.code).toBe("PRESCRIPTION_SAFETY_ACK_REQUIRED");
    expect(rejection.userMessagePtBr).toBe(
      "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.",
    );
    expect(rejection.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);

    const alertIds = rejection.alerts.map((alert) => alert.id);
    const created = await prescribe(target, [AMOXICILLIN], {
      safetyOverride: { acknowledgedAlertIds: alertIds, justification: JUSTIFICATION },
    });

    const [listed] = await listClinicalDocuments(
      doctorActor,
      { encounterId: target.encounterId },
      CLIENT_META,
      db,
    );
    expect(listed?.id).toBe(created.id);
    expect(listed !== undefined && "payload" in listed ? listed.payload.safetyReview : null).toEqual({
      alerts: [{ id: alertIds[0], kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" }],
      override: { acknowledgedAlertIds: alertIds, justification: JUSTIFICATION },
    });

    const overrideAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PRESCRIPTION_SAFETY_OVERRIDDEN"),
        ),
      );
    expect(overrideAudits).toHaveLength(1);
    expect(overrideAudits[0]?.actorId).toBe(doctorActor.userId);
    expect(overrideAudits[0]?.patientId).toBe(target.patientId);
    expect(overrideAudits[0]?.metadata).toEqual({
      alerts: [{ idSha256: sha256(alertIds[0] ?? ""), kind: "ALLERGY_CROSS_REACTIVITY" }],
    });
  });

  it("rejects an override that does not cover an allergy recorded after it was written", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");
    const staleIds = (await issueRejection(prescribe(target, [AMOXICILLIN]))).alerts.map(
      (alert) => alert.id,
    );

    await recordAllergy(target.patientId, "Amoxicilina");
    const rejection = await issueRejection(
      prescribe(target, [AMOXICILLIN], {
        safetyOverride: { acknowledgedAlertIds: staleIds, justification: JUSTIFICATION },
      }),
    );

    expect(rejection.alerts.map((alert) => alert.kind).sort()).toEqual([
      "ALLERGY_CROSS_REACTIVITY",
      "ALLERGY_DIRECT",
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  it("requires an override for a CRITICAL interaction with a continuous medication", async () => {
    const target = await newPatientInConsultation();
    await recordContinuousMedication(target.patientId, "Varfarina 5 mg");

    const rejection = await issueRejection(prescribe(target, ["Ibuprofeno 600 mg (comprimido)"]));

    expect(rejection.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);
  });

  it("issues over a WARNING alone without an override or an override audit", async () => {
    const target = await newPatientInConsultation();
    await recordContinuousMedication(target.patientId, "Losartana Potássica 50 mg (comprimido)");

    const created = await prescribe(target, ["Espironolactona 25 mg (comprimido)"]);

    const overrideAudits = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PRESCRIPTION_SAFETY_OVERRIDDEN"),
        ),
      );
    expect(overrideAudits).toHaveLength(0);
  });

  it("rejects an override whose justification is shorter than 10 characters", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");
    const alertIds = (await issueRejection(prescribe(target, [AMOXICILLIN]))).alerts.map(
      (alert) => alert.id,
    );

    await expect(
      prescribe(target, [AMOXICILLIN], {
        safetyOverride: { acknowledgedAlertIds: alertIds, justification: "ciente" },
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  it("raises an unverified alert for a pending patient-reported allergy and issues only with the override", async () => {
    const target = await newPatientInConsultation();
    const linkId = generateUuidV7();
    await db.insert(patientOnboardingLinks).values({
      id: linkId,
      tokenHash: sha256(`rx-onboarding-${linkId}`),
      createdByUserId: secretaryUserId,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: new Date(),
      patientId: target.patientId,
    });
    await db.insert(patientAllergyReports).values({
      patientId: target.patientId,
      source: "ONBOARDING",
      onboardingLinkId: linkId,
      reportedText: "Dipirona e pólen",
    });

    const rejection = await issueRejection(prescribe(target, ["Dipirona 500 mg (comprimido)"]));

    expect(rejection.alerts.map(({ kind, severity, titlePt }) => ({ kind, severity, titlePt }))).toEqual([
      {
        kind: "ALLERGY_DIRECT",
        severity: "CRITICAL",
        titlePt: "Alergia direta registrada: Dipirona e pólen (relatada pelo paciente, não verificada)",
      },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);

    const created = await prescribe(target, ["Dipirona 500 mg (comprimido)"], {
      safetyOverride: {
        acknowledgedAlertIds: rejection.alerts.map((alert) => alert.id),
        justification: JUSTIFICATION,
      },
    });
    expect(await documentsOf(target.encounterId)).toEqual([{ id: created.id }]);
  });
});
