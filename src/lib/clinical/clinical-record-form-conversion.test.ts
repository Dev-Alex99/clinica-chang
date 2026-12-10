import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicalRecords,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { convertClinicalRecordForm } from "./clinical-record-form-conversion";
import type { SpecialtyPayload } from "./clinical-schemas";
import {
  ClinicalRecordImmutableError,
  ClinicalValidationError,
  createClinicalRecord,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinical-record-form-conversion",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** What the old substring heuristic saved for a Ginecologia encounter ("ECO" opened Ultrassom). */
const LEGACY_ULTRASOUND_PAYLOAD: SpecialtyPayload = {
  specialty: "ULTRASSONOGRAFIA",
  schemaVersion: 1,
  examType: "Ultrassonografia Transvaginal",
  findingsByRegion: [{ region: "Útero", description: "Anteversoflexão, contornos regulares." }],
  conclusion: "Exame sem alterações.",
};

describe("converting a legacy prontuário draft to its encounter's clinical form", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const doctorUserId = generateUuidV7();
  const doctorProfId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();
  const ginecologiaId = generateUuidV7();
  let doctorActor: AuthActor;

  async function startEncounter(): Promise<string> {
    const encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId: ginecologiaId,
      roomId,
      queueNumber: `V${generateUuidV7().slice(-5)}`,
      status: "IN_PROGRESS",
      checkedInBy: doctorUserId,
    });
    return encounterId;
  }

  /** A draft saved before ticket 06, whose payload no longer matches the encounter's form. */
  async function insertLegacyDraft(): Promise<string> {
    const recordId = generateUuidV7();
    await db.insert(clinicalRecords).values({
      id: recordId,
      encounterId: await startEncounter(),
      patientId,
      professionalId: doctorProfId,
      specialtyId: ginecologiaId,
      subjective: "Dor pélvica há uma semana.",
      objective: "Abdome flácido, indolor.",
      plan: "Retorno com exames.",
      schemaVersion: "ultrasound_v1",
      specialtyPayload: LEGACY_ULTRASOUND_PAYLOAD,
    });
    return recordId;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });

    await db.insert(users).values({
      id: doctorUserId,
      email: `formconv.${runSuffix}@clinicachang.local`,
      passwordHash: DUMMY_HASH,
      fullName: "Dra. Conversão Teste",
    });
    await db.insert(rooms).values({
      id: roomId,
      code: `FC-${runSuffix.slice(0, 8)}`,
      namePt: `Consultório Conversão ${runSuffix}`,
    });
    await db.insert(specialties).values({
      id: ginecologiaId,
      code: `FC_GINECO_${runSuffix}`,
      namePt: `Ginecologia ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
    });
    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `FC${runSuffix.slice(-6)}`,
      councilUf: "BA",
      cboCode: "225250",
      signatureTitlePt: "Dra. Conversão Teste — CRM-BA",
    });
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Conversão ${runSuffix}`,
      birthDate: "1988-03-02",
      biologicalSex: "FEMALE",
      motherName: "Maria Teste",
      phone: "71999990001",
      createdBy: doctorUserId,
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `FC${runSuffix.slice(-6)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  it("refuses to save a legacy draft with a dedicated error code the workspace can act on", async () => {
    const recordId = await insertLegacyDraft();

    const attempt = updateClinicalRecord(
      doctorActor,
      recordId,
      { subjective: "Dor pélvica há uma semana, piora à noite.", specialtyPayload: LEGACY_ULTRASOUND_PAYLOAD },
      CLIENT_META,
      db,
    );

    await expect(attempt).rejects.toBeInstanceOf(ClinicalValidationError);
    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      code: "SPECIALTY_FORM_MISMATCH",
      userMessagePtBr: "O formulário clínico enviado não corresponde à especialidade do atendimento.",
    });
  });

  it("refuses to sign a draft whose form differs from the encounter's, so the wrong form never becomes permanent", async () => {
    const recordId = await insertLegacyDraft();

    await expect(signClinicalRecord(doctorActor, recordId, CLIENT_META, db)).rejects.toMatchObject({
      statusCode: 422,
      code: "SPECIALTY_FORM_MISMATCH",
    });
    const [stored] = await db
      .select({ status: clinicalRecords.status })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId));
    expect(stored?.status).toBe("DRAFT");

    const { record: converted } = await convertClinicalRecordForm(doctorActor, recordId, CLIENT_META, db);
    const signed = await signClinicalRecord(doctorActor, converted.id, CLIENT_META, db);
    expect(signed.status).toBe("SIGNED");
  });

  it("replaces the structured form, keeping its filled fields as text in the Objetivo and recording who converted it", async () => {
    const recordId = await insertLegacyDraft();

    const { record: converted, preservedText } = await convertClinicalRecordForm(doctorActor, recordId, CLIENT_META, db);

    const previousForm = [
      "Tipo de exame: Ultrassonografia Transvaginal",
      "Achados — Útero: Anteversoflexão, contornos regulares.",
      "Conclusão: Exame sem alterações.",
    ].join("\n");
    expect(preservedText).toMatch(
      /^Dados do formulário anterior \(Ultrassonografia\), convertidos em \d{2}\/\d{2}\/\d{4}:\n/,
    );
    expect(preservedText?.endsWith(`:\n${previousForm}`)).toBe(true);
    expect(converted.objective).toBe(`Abdome flácido, indolor.\n${preservedText ?? ""}`);

    expect(converted.specialtyPayload).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      vitals: {},
      physicalExam: null,
      followUpDays: null,
    });
    expect(converted.schemaVersion).toBe("general_medicine_v1");
    expect(converted.subjective).toBe("Dor pélvica há uma semana.");
    expect(converted.plan).toBe("Retorno com exames.");
    expect(converted.status).toBe("DRAFT");

    const audits = await db
      .select({ actorId: auditLogs.actorId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, recordId),
          eq(auditLogs.action, "CLINICAL_RECORD_FORM_CONVERTED"),
        ),
      );
    expect(audits).toEqual([
      {
        actorId: doctorUserId,
        metadata: {
          fromForm: "ULTRASSONOGRAFIA",
          toForm: "CLINICA_GERAL",
          discardedFields: ["conclusion", "examType", "findingsByRegion"],
          preservedIn: "objective",
        },
      },
    ]);

    const saved = await updateClinicalRecord(
      doctorActor,
      recordId,
      {
        subjective: "Dor pélvica há uma semana, piora à noite.",
        objective: converted.objective,
        specialtyPayload: converted.specialtyPayload,
        expectedUpdatedAt: converted.updatedAt.toISOString(),
      },
      CLIENT_META,
      db,
    );
    expect(saved.subjective).toBe("Dor pélvica há uma semana, piora à noite.");
  });

  it("refuses to convert, discarding nothing, when the preserved fields would not fit in the Objetivo", async () => {
    const recordId = await insertLegacyDraft();
    await db.update(clinicalRecords).set({ objective: "x".repeat(19_990) }).where(eq(clinicalRecords.id, recordId));

    await expect(convertClinicalRecordForm(doctorActor, recordId, CLIENT_META, db)).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr:
        "Os dados do formulário anterior não cabem no campo Objetivo. Resuma o Objetivo e tente converter novamente.",
    });
    const [stored] = await db
      .select({ specialtyPayload: clinicalRecords.specialtyPayload })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId));
    expect(stored?.specialtyPayload).toEqual(LEGACY_ULTRASOUND_PAYLOAD);
  });

  it("refuses to convert a prontuário that already uses its encounter's form", async () => {
    const draft = await createClinicalRecord(
      doctorActor,
      { encounterId: await startEncounter(), specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 } },
      CLIENT_META,
      db,
    );

    await expect(convertClinicalRecordForm(doctorActor, draft.id, CLIENT_META, db)).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O prontuário já usa o formulário clínico da especialidade do atendimento.",
    });
    const audits = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, draft.id), eq(auditLogs.action, "CLINICAL_RECORD_FORM_CONVERTED")),
      );
    expect(audits).toEqual([]);
  });

  it("never converts a signed prontuário", async () => {
    const draft = await createClinicalRecord(
      doctorActor,
      { encounterId: await startEncounter(), specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 } },
      CLIENT_META,
      db,
    );
    await signClinicalRecord(doctorActor, draft.id, CLIENT_META, db);

    await expect(
      convertClinicalRecordForm(doctorActor, draft.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(ClinicalRecordImmutableError);
  });
});
