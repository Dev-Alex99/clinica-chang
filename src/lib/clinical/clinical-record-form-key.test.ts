import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { encounters, patients, professionals, rooms, specialties, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createSpecialty } from "@/lib/admin/specialties-service";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { SpecialtyPayload } from "./clinical-schemas";
import {
  ClinicalValidationError,
  createClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";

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
  let databases: TestDatabases;
  let scope: TenantScope;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const doctorUserId = generateUuidV7();
  const doctorProfId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();
  const generalSpecialtyId = generateUuidV7();
  const ultrasoundSpecialtyId = generateUuidV7();


  let doctorActor: AuthActor;

  /** A fresh IN_PROGRESS encounter of `specialtyId` assigned to the test doctor. */
  async function startEncounter(specialtyId: string): Promise<string> {
    const encounterId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(encounters).values({
        id: encounterId,
        patientId,
        professionalId: doctorProfId,
        specialtyId,
        roomId,
        queueNumber: `F${generateUuidV7().slice(-5)}`,
        status: "IN_PROGRESS",
        checkedInBy: doctorUserId,
      }),
    );
    return encounterId;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    scope = (await createTestClinic(databases)).scope;

    await scope.run((tx) =>
      tx.insert(users).values([
        {
          id: doctorUserId,
          email: `formkey.${runSuffix}@clinicachang.local`,
          passwordHash: DUMMY_HASH,
          fullName: "Dra. Formulário Teste",
        },
      ]),
    );
    await scope.run((tx) =>
      tx.insert(rooms).values({
        id: roomId,
        code: `FK-${runSuffix.slice(0, 8)}`,
        namePt: `Consultório Formulário ${runSuffix}`,
      }),
    );
    await scope.run((tx) =>
      tx.insert(specialties).values([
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
      ]),
    );
    await scope.run((tx) =>
      tx.insert(professionals).values({
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `FK${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: "Dra. Formulário Teste — CRM-BA",
      }),
    );
    await scope.run((tx) =>
      tx.insert(patients).values({
        id: patientId,
        fullName: `Paciente Formulário ${runSuffix}`,
        birthDate: "1990-01-15",
        biologicalSex: "FEMALE",
        motherName: "Maria Teste",
        phone: "71999990000",
        createdBy: doctorUserId,
      }),
    );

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
    await databases.end();
  });

  it("rejects with 422 an Ultrassom payload when creating the prontuário of a Clínica Geral encounter", async () => {
    const encounterId = await startEncounter(generalSpecialtyId);

    const attempt = createClinicalRecord(
      scope,
      doctorActor,
      { encounterId, specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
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
      scope,
      doctorActor,
      { encounterId, subjective: "Dor lombar.", specialtyPayload: GENERAL_PAYLOAD },
      CLIENT_META,
    );

    const attempt = updateClinicalRecord(
      scope,
      doctorActor,
      draft.id,
      { specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
    );

    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O formulário clínico enviado não corresponde à especialidade do atendimento.",
    });
    const unchanged = await updateClinicalRecord(
      scope,
      doctorActor,
      draft.id,
      { specialtyPayload: { ...GENERAL_PAYLOAD, physicalExam: "Sem alterações." } },
      CLIENT_META,
    );
    expect(unchanged.specialtyPayload.specialty).toBe("CLINICA_GERAL");
  });

  it("opens Clínica Geral, never Ultrassom, for a Ginecologia created in /admin without choosing a form", async () => {
    const admin: AuthActor = {
      userId: doctorUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    const ginecologia = await createSpecialty(
      scope,
      admin,
      { name: `Ginecologia ${runSuffix}`, code: `GINECO_${runSuffix}` },
      CLIENT_META,
    );

    expect(formKeyForPayloadSchemaKey(ginecologia.payloadSchemaKey)).toBe("CLINICA_GERAL");

    const ultrasoundAttempt = createClinicalRecord(
      scope,
      doctorActor,
      { encounterId: await startEncounter(ginecologia.id), specialtyPayload: ULTRASOUND_PAYLOAD },
      CLIENT_META,
    );
    await expect(ultrasoundAttempt).rejects.toMatchObject({ statusCode: 422 });
    const record = await createClinicalRecord(
      scope,
      doctorActor,
      { encounterId: await startEncounter(ginecologia.id), specialtyPayload: GENERAL_PAYLOAD },
      CLIENT_META,
    );
    expect(record.schemaVersion).toBe("general_medicine_v1");
  });

  it("opens Pediatria for a specialty created in /admin with the Pediatria form, and refuses Clínica Geral there", async () => {
    const admin: AuthActor = {
      userId: doctorUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    const pediatria = await createSpecialty(
      scope,
      admin,
      { name: `Pediatria ${runSuffix}`, code: `PED_${runSuffix}`, formKey: "PEDIATRIA" },
      CLIENT_META,
    );

    expect(pediatria.payloadSchemaKey).toBe("pediatrics_v1");
    expect(formKeyForPayloadSchemaKey(pediatria.payloadSchemaKey)).toBe("PEDIATRIA");
    await expect(
      createClinicalRecord(
        scope,
        doctorActor,
        { encounterId: await startEncounter(pediatria.id), specialtyPayload: GENERAL_PAYLOAD },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 422 });
    const record = await createClinicalRecord(
      scope,
      doctorActor,
      {
        encounterId: await startEncounter(pediatria.id),
        specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 1, values: {} },
      },
      CLIENT_META,
    );
    expect(record.schemaVersion).toBe("pediatrics_v1");
  });

  it("no longer accepts a specialtyId that would override the encounter's specialty", async () => {
    const encounterId = await startEncounter(generalSpecialtyId);
    const requestBody = {
      encounterId,
      specialtyId: ultrasoundSpecialtyId,
      specialtyPayload: ULTRASOUND_PAYLOAD,
    };

    await expect(
      createClinicalRecord(scope, doctorActor, requestBody, CLIENT_META),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
