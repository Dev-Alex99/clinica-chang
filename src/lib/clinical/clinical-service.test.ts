import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  ciap2Codes,
  cid10Codes,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  addClinicalRecordAddendum,
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalValidationError,
  computeClinicalRecordContentHash,
  createClinicalRecord,
  createPatientAllergy,
  getClinicalRecordById,
  listClinicalRecords,
  listPatientAllergies,
  searchClinicalCodes,
  signClinicalRecord,
  updateClinicalRecord,
  updatePatientAllergy,
} from "./clinical-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

describe("Clinical records, allergies, addendums, and catalog codes integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let secondDoctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;

  let patientId: string;
  let generalSpecialtyId: string;
  let allergySpecialtyId: string;
  let ultrasoundSpecialtyId: string;
  let psychologySpecialtyId: string;
  let roomId: string;
  let encounterGeneralId: string;
  let encounterAllergyId: string;
  let encounterUltrasoundId: string;
  let encounterPsychologyId: string;

  let createdGeneralRecordId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-clinical-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const secondDoctorUserId = generateUuidV7();
    const secondDoctorProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc1.clin.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Carlos Chang Teste",
      },
      {
        id: secondDoctorUserId,
        email: `doc2.clin.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Mariana Oliveira Teste",
      },
      {
        id: secretaryUserId,
        email: `sec.clin.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Clínica Teste",
      },
      {
        id: adminUserId,
        email: `adm.clin.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Clínico Teste",
      },
    ]);

    roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `CLN-${runSuffix.slice(0, 8)}`,
      namePt: `Consultório Clínico ${runSuffix}`,
      roomType: "GENERAL",
    });

    generalSpecialtyId = generateUuidV7();
    allergySpecialtyId = generateUuidV7();
    ultrasoundSpecialtyId = generateUuidV7();
    psychologySpecialtyId = generateUuidV7();

    await db.insert(specialties).values([
      {
        id: generalSpecialtyId,
        code: `GEN_${runSuffix}`,
        namePt: "Clínica Geral",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "general_medicine_v1",
        defaultDurationMin: 30,
      },
      {
        id: allergySpecialtyId,
        code: `ALG_${runSuffix}`,
        namePt: "Alergologia e Imunologia",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "allergy_immunology_v1",
        defaultDurationMin: 40,
      },
      {
        id: ultrasoundSpecialtyId,
        code: `USG_${runSuffix}`,
        namePt: "Ultrassonografia",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "ultrasound_v1",
        defaultDurationMin: 30,
      },
      {
        id: psychologySpecialtyId,
        code: `PSI_${runSuffix}`,
        namePt: "Psicologia",
        recordDomain: "PSYCHOLOGY",
        payloadSchemaKey: "psychology_v1",
        defaultDurationMin: 50,
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `C1${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: `Dr. Carlos Chang Teste — CRM-BA C1${runSuffix.slice(-6)}`,
      },
      {
        id: secondDoctorProfId,
        userId: secondDoctorUserId,
        councilType: "CRM",
        councilNumber: `C2${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225320",
        defaultRoomId: roomId,
        signatureTitlePt: `Dra. Mariana Oliveira Teste — CRM-BA C2${runSuffix.slice(-6)}`,
      },
    ]);

    // Ensure CID-10 and CIAP-2 test codes exist in test DB
    await db
      .insert(cid10Codes)
      .values([
        {
          code: "I10",
          descriptionPt: "Hipertensão essencial (primária)",
          category: "I10",
        },
        {
          code: "J30.4",
          descriptionPt: "Rinite alérgica não especificada",
          category: "J30",
        },
        {
          code: "K76.0",
          descriptionPt: "Degeneração gordurosa do fígado (esteatose hepática)",
          category: "K76",
        },
      ])
      .onConflictDoNothing({ target: cid10Codes.code });

    await db
      .insert(ciap2Codes)
      .values([
        {
          code: "K86",
          descriptionPt: "Hipertensão sem complicações",
          chapter: "K",
          component: 7,
        },
        {
          code: "R97",
          descriptionPt: "Rinite alérgica",
          chapter: "R",
          component: 7,
        },
      ])
      .onConflictDoNothing({ target: ciap2Codes.code });

    patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Clínico ${runSuffix}`,
      birthDate: "1988-04-12",
      biologicalSex: "FEMALE",
      motherName: "Maria Teste",
      phone: "71999997777",
      createdBy: secretaryUserId,
    });

    encounterGeneralId = generateUuidV7();
    encounterAllergyId = generateUuidV7();
    encounterUltrasoundId = generateUuidV7();
    encounterPsychologyId = generateUuidV7();

    await db.insert(encounters).values([
      {
        id: encounterGeneralId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: generalSpecialtyId,
        roomId,
        queueNumber: `G${runSuffix.slice(-5)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
      {
        id: encounterAllergyId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: allergySpecialtyId,
        roomId,
        queueNumber: `A${runSuffix.slice(-5)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
      {
        id: encounterUltrasoundId,
        patientId,
        professionalId: secondDoctorProfId,
        specialtyId: ultrasoundSpecialtyId,
        roomId,
        queueNumber: `U${runSuffix.slice(-5)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
      {
        id: encounterPsychologyId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: psychologySpecialtyId,
        roomId,
        queueNumber: `P${runSuffix.slice(-5)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
    ]);

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `C1${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    secondDoctorActor = {
      userId: secondDoctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: secondDoctorProfId,
      councilType: "CRM",
      councilNumber: `C2${runSuffix.slice(-6)}`,
      councilActive: true,
    };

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
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates and updates a DRAFT clinical record (CLINICA_GERAL) with atomic audit logs", async () => {
    const created = await createClinicalRecord(
      doctorActor,
      {
        encounterId: encounterGeneralId,
        patientId,
        subjective: "Cefaleia occipital há 3 dias.",
        objective: "Bom estado geral, corada, hidratada.",
        assessment: "Hipertensão arterial em ajuste terapêutico.",
        plan: "Manter losartana 50mg/dia e retorno em 30 dias.",
        primaryCid10Code: "I10",
        secondaryCid10Codes: [],
        ciap2Codes: ["K86"],
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          vitals: {
            bpSystolic: 138,
            bpDiastolic: 88,
            heartRate: 76,
            temperatureC: 36.5,
            spo2: 98,
            weightKg: 68.4,
            heightCm: 165,
          },
          physicalExam: "Ausculta cardiopulmonar sem alterações.",
          followUpDays: 30,
        },
      },
      clientMeta,
      db,
    );

    createdGeneralRecordId = created.id;

    expect(created.status).toBe("DRAFT");
    expect(created.signedAt).toBeNull();
    expect(created.contentHash).toBeNull();
    expect(created.schemaVersion).toBe("general_medicine_v1");
    expect(created.primaryCid10Code).toBe("I10");
    expect(created.ciap2Codes).toEqual(["K86"]);
    expect(created.professional.fullName).toBe("Dr. Carlos Chang Teste");
    expect(created.professional.councilType).toBe("CRM");
    expect(created.addendums).toHaveLength(0);

    // Rejects another doctor trying to edit someone else's DRAFT
    await expect(
      updateClinicalRecord(
        secondDoctorActor,
        created.id,
        { assessment: "Tentativa de outro médico" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Rejects a write based on an outdated version of the draft
    await expect(
      updateClinicalRecord(
        doctorActor,
        created.id,
        { expectedUpdatedAt: new Date(0).toISOString(), assessment: "Versão antiga" },
        clientMeta,
        db,
      ),
    ).rejects.toMatchObject({ code: "CLINICAL_RECORD_STALE" });

    // The same editor retrying after a lost response is accepted.
    const editorId = generateUuidV7();
    const staleVersion = new Date(0).toISOString();
    await updateClinicalRecord(
      doctorActor,
      created.id,
      { editorId, objective: "Primeira tentativa" },
      clientMeta,
      db,
    );
    await expect(
      updateClinicalRecord(
        doctorActor,
        created.id,
        { editorId, expectedUpdatedAt: staleVersion, objective: "Nova tentativa" },
        clientMeta,
        db,
      ),
    ).resolves.toMatchObject({ objective: "Nova tentativa" });

    // Owner updates DRAFT successfully
    const updated = await updateClinicalRecord(
      doctorActor,
      created.id,
      {
        plan: "Ajustar losartana 50mg 12/12h, solicitar exames laboratoriais e retorno em 15 dias.",
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          vitals: {
            bpSystolic: 134,
            bpDiastolic: 84,
            heartRate: 74,
            temperatureC: 36.5,
            spo2: 99,
            weightKg: 68.4,
            heightCm: 165,
          },
          physicalExam: "Ausculta cardiopulmonar limpa, sem edemas.",
          followUpDays: 15,
        },
      },
      clientMeta,
      db,
    );

    expect(updated.status).toBe("DRAFT");
    expect(updated.plan).toContain("retorno em 15 dias");
    if (updated.specialtyPayload.specialty === "CLINICA_GERAL") {
      expect(updated.specialtyPayload.followUpDays).toBe(15);
    }

    const audits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, created.id));
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("CLINICAL_RECORD_CREATED");
    expect(actions).toContain("CLINICAL_RECORD_UPDATED");
  });

  it("supports ALERGOLOGIA and ULTRASSONOGRAFIA versioned specialty payloads and blocks PSYCHOLOGY domain", async () => {
    const allergyRecord = await createClinicalRecord(
      doctorActor,
      {
        encounterId: encounterAllergyId,
        subjective: "Espirros matinais e prurido nasal.",
        assessment: "Rinite alérgica persistente.",
        primaryCid10Code: "J30.4",
        ciap2Codes: ["R97"],
        specialtyPayload: {
          specialty: "ALERGOLOGIA",
          schemaVersion: 1,
          triggers: ["Ácaros", "Poeira doméstica"],
          prickTestResults: [
            { allergen: "Dermatophagoides pteronyssinus", whealMm: 7.5, positive: true },
            { allergen: "Epitélio de gato", whealMm: 0, positive: false },
          ],
          immunotherapyProtocol: {
            vaccineName: "Extrato de Ácaros Sublingual",
            dose: "3 gotas/dia",
            batch: "LOT-2026-A",
            nextDoseDate: "2026-12-15",
            observationMinutes: 30,
          },
          anaphylaxisActionPlan: "Orientado uso de adrenalina autoinjetável em caso de reação sistêmica.",
        },
      },
      clientMeta,
      db,
    );

    expect(allergyRecord.schemaVersion).toBe("allergy_immunology_v1");
    expect(allergyRecord.specialtyPayload.specialty).toBe("ALERGOLOGIA");

    const usgRecord = await createClinicalRecord(
      secondDoctorActor,
      {
        encounterId: encounterUltrasoundId,
        assessment: "Esteatose hepática grau I.",
        primaryCid10Code: "K76.0",
        specialtyPayload: {
          specialty: "ULTRASSONOGRAFIA",
          schemaVersion: 1,
          examType: "Ultrassonografia de Abdome Total",
          clinicalIndication: "Investigação de dor abdominal.",
          equipment: "GE Logiq P9",
          probe: "Convexo 3.5 MHz",
          findingsByRegion: [
            { region: "Fígado", description: "Dimensões normais, ecogenicidade aumentada difusamente." },
            { region: "Vesícula biliar", description: "Normodistendida, paredes finas, sem cálculos." },
          ],
          conclusion: "Sinais ultrassonográficos de esteatose hepática grau I.",
          recommendations: "Correlação clínica e laboratorial.",
        },
      },
      clientMeta,
      db,
    );

    expect(usgRecord.schemaVersion).toBe("ultrasound_v1");
    expect(usgRecord.specialtyPayload.specialty).toBe("ULTRASSONOGRAFIA");

    // Must block creating a PSYCHOLOGY specialty record in medical clinical_records
    await expect(
      createClinicalRecord(
        doctorActor,
        {
          encounterId: encounterPsychologyId,
          specialtyPayload: {
            specialty: "CLINICA_GERAL",
            schemaVersion: 1,
          },
        },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    // Invalid payload schemaVersion must fail Zod validation
    await expect(
      createClinicalRecord(
        doctorActor,
        {
          encounterId: encounterGeneralId,
          specialtyPayload: {
            specialty: "CLINICA_GERAL",
            // @ts-expect-error testing invalid schemaVersion rejection
            schemaVersion: 2,
          },
        },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("rejects addendum on DRAFT, signs record with deterministic SHA-256 hash, blocks mutation after sign, and appends addendum", async () => {
    // Addendum on DRAFT must be rejected
    await expect(
      addClinicalRecordAddendum(
        doctorActor,
        createdGeneralRecordId,
        {
          reason: "Complemento",
          content: "Não deve permitir adendo em rascunho.",
        },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    // Sign record
    const signed = await signClinicalRecord(
      doctorActor,
      createdGeneralRecordId,
      clientMeta,
      db,
    );

    expect(signed.status).toBe("SIGNED");
    expect(signed.signedAt).toBeInstanceOf(Date);
    expect(signed.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const expectedHash = computeClinicalRecordContentHash({
      id: signed.id,
      encounterId: signed.encounterId,
      patientId: signed.patientId,
      professionalId: signed.professionalId,
      specialtyId: signed.specialtyId,
      subjective: signed.subjective,
      objective: signed.objective,
      assessment: signed.assessment,
      plan: signed.plan,
      vitalSigns: signed.vitalSigns,
      primaryCid10Code: signed.primaryCid10Code,
      secondaryCid10Codes: signed.secondaryCid10Codes,
      ciap2Codes: signed.ciap2Codes,
      schemaVersion: signed.schemaVersion,
      specialtyPayload: signed.specialtyPayload,
    });
    expect(signed.contentHash).toBe(expectedHash);

    // Updating a SIGNED record must fail with ClinicalRecordImmutableError (409)
    let updateErr: unknown;
    try {
      await updateClinicalRecord(
        doctorActor,
        createdGeneralRecordId,
        { assessment: "Tentativa de alteração pós-assinatura" },
        clientMeta,
        db,
      );
    } catch (error: unknown) {
      updateErr = error;
    }

    expect(updateErr).toBeInstanceOf(ClinicalRecordImmutableError);
    if (updateErr instanceof ClinicalRecordImmutableError) {
      expect(updateErr.statusCode).toBe(409);
      expect(updateErr.userMessagePtBr).toBe(
        "Prontuário já assinado não pode ser alterado. Utilize um Adendo.",
      );
    }

    // Re-signing a SIGNED record must also fail with ClinicalRecordImmutableError (409)
    await expect(
      signClinicalRecord(doctorActor, createdGeneralRecordId, clientMeta, db),
    ).rejects.toBeInstanceOf(ClinicalRecordImmutableError);

    // Append-only addendum on SIGNED record succeeds
    const addendum = await addClinicalRecordAddendum(
      doctorActor,
      createdGeneralRecordId,
      {
        reason: "Complemento de orientação",
        content: "Paciente orientada a aferir PA diariamente e trazer diário no retorno.",
      },
      clientMeta,
      db,
    );

    expect(addendum.clinicalRecordId).toBe(createdGeneralRecordId);
    expect(addendum.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(addendum.author.fullName).toBe("Dr. Carlos Chang Teste");

    // Get by ID and List include addendums and write CLINICAL_RECORD_VIEWED audit logs
    const detail = await getClinicalRecordById(
      doctorActor,
      createdGeneralRecordId,
      clientMeta,
      db,
    );
    expect(detail.addendums).toHaveLength(1);
    expect(detail.addendums[0]?.id).toBe(addendum.id);

    const listedByPatient = await listClinicalRecords(
      doctorActor,
      { patientId },
      clientMeta,
      db,
    );
    expect(listedByPatient.length).toBeGreaterThanOrEqual(3);
    const matchingRecord = listedByPatient.find((r) => r.id === createdGeneralRecordId);
    expect(matchingRecord?.addendums).toHaveLength(1);

    const listedByEncounter = await listClinicalRecords(
      doctorActor,
      { encounterId: encounterGeneralId },
      clientMeta,
      db,
    );
    expect(listedByEncounter).toHaveLength(1);
    expect(listedByEncounter[0]?.id).toBe(createdGeneralRecordId);

    const signedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, createdGeneralRecordId),
          eq(auditLogs.action, "CLINICAL_RECORD_SIGNED"),
        ),
      );
    expect(signedAudits).toHaveLength(1);

    const addendumAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, addendum.id),
          eq(auditLogs.action, "CLINICAL_ADDENDUM_CREATED"),
        ),
      );
    expect(addendumAudits).toHaveLength(1);

    const viewedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "CLINICAL_RECORD_VIEWED"),
        ),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(3);

    await expect(
      getClinicalRecordById(doctorActor, generateUuidV7(), clientMeta, db),
    ).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
  });

  it("performs patient allergy CRUD with audit logs", async () => {
    const created = await createPatientAllergy(
      doctorActor,
      patientId,
      {
        category: "MEDICATION",
        substance: "Dipirona sódica",
        reaction: "Angioedema periorbital",
        severity: "SEVERE",
      },
      clientMeta,
      db,
    );

    expect(created.substance).toBe("Dipirona sódica");
    expect(created.severity).toBe("SEVERE");
    expect(created.status).toBe("ACTIVE");
    expect(created.recordedByProfessional.fullName).toBe("Dr. Carlos Chang Teste");

    const listed = await listPatientAllergies(doctorActor, patientId, clientMeta, db);
    expect(listed.some((a) => a.id === created.id)).toBe(true);

    const updated = await updatePatientAllergy(
      doctorActor,
      patientId,
      created.id,
      {
        severity: "LIFE_THREATENING",
        status: "ACTIVE",
        reaction: "Angioedema e broncoespasmo",
      },
      clientMeta,
      db,
    );

    expect(updated.severity).toBe("LIFE_THREATENING");
    expect(updated.reaction).toBe("Angioedema e broncoespasmo");

    const allergyAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, created.id));
    const actions = allergyAudits.map((a) => a.action);
    expect(actions).toContain("PATIENT_ALLERGY_CREATED");
    expect(actions).toContain("PATIENT_ALLERGY_UPDATED");
  });

  it("searches CID-10 and CIAP-2 reference catalogs by code and Portuguese description", async () => {
    const cidByCode = await searchClinicalCodes(
      doctorActor,
      { system: "CID10", q: "J30" },
      db,
    );
    expect(cidByCode.system).toBe("CID10");
    expect(cidByCode.items.some((item) => item.code === "J30.4")).toBe(true);

    const cidByDesc = await searchClinicalCodes(
      doctorActor,
      { system: "CID10", q: "Hipertensão" },
      db,
    );
    expect(cidByDesc.items.some((item) => item.code === "I10")).toBe(true);

    const ciapByCode = await searchClinicalCodes(
      doctorActor,
      { system: "CIAP2", q: "R97" },
      db,
    );
    expect(ciapByCode.system).toBe("CIAP2");
    expect(ciapByCode.items.some((item) => item.code === "R97")).toBe(true);

    const ciapByDesc = await searchClinicalCodes(
      doctorActor,
      { system: "CIAP2", q: "Rinite" },
      db,
    );
    expect(ciapByDesc.items.some((item) => item.code === "R97")).toBe(true);
  });

  it("enforces 403 RBAC denial for SECRETARY and ADMIN-only across clinical records, allergies, and catalogs", async () => {
    for (const deniedActor of [secretaryActor, adminActor]) {
      await expect(
        listClinicalRecords(deniedActor, { patientId }, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        getClinicalRecordById(deniedActor, createdGeneralRecordId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        createClinicalRecord(
          deniedActor,
          {
            encounterId: encounterGeneralId,
            specialtyPayload: {
              specialty: "CLINICA_GERAL",
              schemaVersion: 1,
            },
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        updateClinicalRecord(
          deniedActor,
          createdGeneralRecordId,
          { assessment: "Proibido" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        signClinicalRecord(deniedActor, createdGeneralRecordId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        addClinicalRecordAddendum(
          deniedActor,
          createdGeneralRecordId,
          { reason: "Proibido", content: "Sem permissão" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        listPatientAllergies(deniedActor, patientId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        createPatientAllergy(
          deniedActor,
          patientId,
          {
            category: "FOOD",
            substance: "Camarão",
            severity: "MODERATE",
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        searchClinicalCodes(deniedActor, { system: "CID10", q: "I10" }, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }
  });
});
