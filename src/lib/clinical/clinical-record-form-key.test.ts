import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { encounters, patients, professionals, rooms, specialties, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createSpecialty } from "@/lib/admin/specialties-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { SpecialtyPayload } from "./clinical-schemas";
import {
  ClinicalValidationError,
  createClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";
import { legacyClinicScope } from "@/test/test-clinic";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinical-record-form-key",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const GENERAL_PAYLOAD: SpecialtyPayload = {
  specialty: "CLINICA_GERAL",
  schemaVersion: 1,
  vitals: {},
  physicalExam: null,
  followUpDays: null,
};

const ULTRASOUND_PAYLOAD: SpecialtyPayload = {
  specialty: "ULTRASSONOGRAFIA",
  schemaVersion: 1,
  examType: "Ultrassonografia de Abdome Total",
  findingsByRegion: [],
};

describe("prontuário specialty payload must match the encounter's clinical form", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const doctorUserId = generateUuidV7();
  const doctorProfId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();
  const generalSpecialtyId = generateUuidV7();
  const ultrasoundSpecialtyId = generateUuidV7();

  const adminUserId = generateUuidV7();

  let adminActor: AuthActor;
  let doctorActor: AuthActor;

  /** A fresh IN_PROGRESS encounter of `specialtyId` assigned to the test doctor. */
  async function startEncounter(specialtyId: string): Promise<string> {
    const encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId,
      roomId,
      queueNumber: `F${generateUuidV7().slice(-5)}`,
      status: "IN_PROGRESS",
      checkedInBy: doctorUserId,
    });
    return encounterId;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });

    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `formkey.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dra. Formulário Teste",
      },
      {
        id: adminUserId,
        email: `formkey.admin.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Admin Formulário Teste",
      },
    ]);
    await db.insert(rooms).values({
      id: roomId,
      code: `FK-${runSuffix.slice(0, 8)}`,
      namePt: `Consultório Formulário ${runSuffix}`,
    });
    await db.insert(specialties).values([
      {
        id: generalSpecialtyId,
        code: `FK_GEN_${runSuffix}`,
        namePt: `Clínica Geral ${runSuffix}`,
        recordDomain: "MEDICAL",
        payloadSchemaKey: "general_medicine_v1",
      },
      {
        id: ultrasoundSpecialtyId,
        code: `FK_USG_${runSuffix}`,
        namePt: `Ultrassonografia ${runSuffix}`,
        recordDomain: "MEDICAL",
        payloadSchemaKey: "ultrasound_v1",
      },
    ]);
    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `FK${runSuffix.slice(-6)}`,
      councilUf: "BA",
      cboCode: "225125",
      signatureTitlePt: "Dra. Formulário Teste — CRM-BA",
    });
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Formulário ${runSuffix}`,
      birthDate: "1990-01-15",
      biologicalSex: "FEMALE",
      motherName: "Maria Teste",
      phone: "71999990000",
      createdBy: doctorUserId,
    });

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
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `FK${runSuffix.slice(-6)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  it("rejects with 422 an Ultrassom payload when creating the prontuário of a Clínica Geral encounter", async () => {
    const encounterId = await startEncounter(generalSpecialtyId);

    const attempt = createClinicalRecord(
      doctorActor,
      { encounterId, specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
      db,
    );

    await expect(attempt).rejects.toBeInstanceOf(ClinicalValidationError);
    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O formulário clínico enviado não corresponde à especialidade do atendimento.",
    });
  });

  it("rejects with 422 an Ultrassom payload when updating the prontuário of a Clínica Geral encounter", async () => {
    const encounterId = await startEncounter(generalSpecialtyId);
    const draft = await createClinicalRecord(
      doctorActor,
      { encounterId, subjective: "Dor lombar.", specialtyPayload: GENERAL_PAYLOAD },
      CLIENT_META,
      db,
    );

    const attempt = updateClinicalRecord(
      doctorActor,
      draft.id,
      { specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
      db,
    );

    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O formulário clínico enviado não corresponde à especialidade do atendimento.",
    });
    const unchanged = await updateClinicalRecord(
      doctorActor,
      draft.id,
      { specialtyPayload: { ...GENERAL_PAYLOAD, physicalExam: "Sem alterações." } },
      CLIENT_META,
      db,
    );
    expect(unchanged.specialtyPayload.specialty).toBe("CLINICA_GERAL");
  });

  it("opens Clínica Geral, never Ultrassom, for a Ginecologia created in /admin without choosing a form", async () => {
    const ginecologia = await createSpecialty(
      legacyClinicScope(db),
      adminActor,
      { name: `Ginecologia ${runSuffix}`, code: `GINECO_${runSuffix}` },
      CLIENT_META,
    );
    expect(formKeyForPayloadSchemaKey(ginecologia.payloadSchemaKey)).toBe("CLINICA_GERAL");

    const ultrasoundAttempt = createClinicalRecord(
      doctorActor,
      { encounterId: await startEncounter(ginecologia.id), specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
      db,
    );
    await expect(ultrasoundAttempt).rejects.toMatchObject({ statusCode: 422 });
    const record = await createClinicalRecord(
      doctorActor,
      { encounterId: await startEncounter(ginecologia.id), specialtyPayload: GENERAL_PAYLOAD },
      CLIENT_META,
      db,
    );
    expect(record.schemaVersion).toBe("general_medicine_v1");
  });

  it("no longer accepts a specialtyId that would override the encounter's specialty", async () => {
    const encounterId = await startEncounter(generalSpecialtyId);
    const requestBody = {
      encounterId,
      specialtyId: ultrasoundSpecialtyId,
      specialtyPayload: ULTRASOUND_PAYLOAD,
    };

    await expect(
      createClinicalRecord(doctorActor, requestBody, CLIENT_META, db),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
