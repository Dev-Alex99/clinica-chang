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
  attachments,
  auditLogs,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { ClinicalValidationError } from "./clinical-service";
import {
  createExamOrder,
  ExamOrderNotFoundError,
  listExamOrders,
  updateExamOrder,
} from "./exam-orders-service";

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

describe("Exam orders service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;

  let patientId: string;
  let otherPatientId: string;
  let labAttachmentId: string;
  let otherPatientAttachmentId: string;
  let primaryOrderId: string;
  let cancellableOrderId: string;
  let pendingOrderId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-exam-orders-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const psychUserId = generateUuidV7();
    const psychProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc.exam.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Carlos Chang Exames",
      },
      {
        id: psychUserId,
        email: `psy.exam.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Helena Psicóloga Exames",
      },
      {
        id: secretaryUserId,
        email: `sec.exam.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Exames Teste",
      },
      {
        id: adminUserId,
        email: `adm.exam.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Exames Teste",
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `E${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Dr. Carlos Chang Exames — CRM-BA E${runSuffix.slice(-6)}`,
      },
      {
        id: psychProfId,
        userId: psychUserId,
        councilType: "CRP",
        councilNumber: `P${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "251510",
        signatureTitlePt: `Dra. Helena Psicóloga Exames — CRP-03 P${runSuffix.slice(-6)}`,
      },
    ]);

    patientId = generateUuidV7();
    otherPatientId = generateUuidV7();
    await db.insert(patients).values([
      {
        id: patientId,
        fullName: `Paciente Exames ${runSuffix}`,
        birthDate: "1982-04-12",
        biologicalSex: "FEMALE",
        motherName: "Maria Teste",
        phone: "71988887777",
        createdBy: secretaryUserId,
      },
      {
        id: otherPatientId,
        fullName: `Outro Paciente Exames ${runSuffix}`,
        birthDate: "1990-02-01",
        biologicalSex: "MALE",
        motherName: "Joana Teste",
        phone: "71977776666",
        createdBy: secretaryUserId,
      },
    ]);

    labAttachmentId = generateUuidV7();
    otherPatientAttachmentId = generateUuidV7();
    await db.insert(attachments).values([
      {
        id: labAttachmentId,
        patientId,
        category: "EXTERNAL_EXAM",
        fileName: "hemograma-completo.pdf",
        mimeType: "application/pdf",
        sizeBytes: 124500,
        storageBucket: "clinica-chang-test",
        storageKey: `exams/${runSuffix}/hemograma-completo.pdf`,
        sha256Checksum: "a".repeat(64),
        uploadedBy: secretaryUserId,
      },
      {
        id: otherPatientAttachmentId,
        patientId: otherPatientId,
        category: "EXTERNAL_EXAM",
        fileName: "outro-exame.pdf",
        mimeType: "application/pdf",
        sizeBytes: 98200,
        storageBucket: "clinica-chang-test",
        storageKey: `exams/${runSuffix}/outro-exame.pdf`,
        sha256Checksum: "b".repeat(64),
        uploadedBy: secretaryUserId,
      },
    ]);

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `E${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: psychProfId,
      councilType: "CRP",
      councilNumber: `P${runSuffix.slice(-6)}`,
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

  it("creates PENDING exam orders with fail-closed audit logs", async () => {
    const created = await createExamOrder(
      doctorActor,
      {
        patientId,
        examName: "Hemograma Completo",
        examCategory: "Laboratorial",
        clinicalIndication: "Investigação de anemia ferropriva.",
      },
      clientMeta,
      db,
    );

    primaryOrderId = created.id;

    expect(created.patientId).toBe(patientId);
    expect(created.status).toBe("PENDING");
    expect(created.examName).toBe("Hemograma Completo");
    expect(created.examCategory).toBe("Laboratorial");
    expect(created.clinicalIndication).toBe("Investigação de anemia ferropriva.");
    expect(created.requestedByProfessionalName).toBe("Dr. Carlos Chang Exames");
    expect(created.resultAttachment).toBeNull();

    const pendingOrder = await createExamOrder(
      doctorActor,
      {
        patientId,
        examName: "TSH e T4 Livre",
        examCategory: "Endocrinologia",
        clinicalIndication: "Rastreamento de hipotireoidismo.",
      },
      clientMeta,
      db,
    );
    pendingOrderId = pendingOrder.id;

    const cancellable = await createExamOrder(
      doctorActor,
      {
        patientId,
        examName: "Radiografia de Tórax PA e Perfil",
        examCategory: "Imagem",
        clinicalIndication: "Tosse persistente.",
      },
      clientMeta,
      db,
    );
    cancellableOrderId = cancellable.id;

    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "EXAM_ORDER_CREATED"),
        ),
      );

    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.patientId).toBe(patientId);
    expect(createdAudits[0]?.resourceType).toBe("exam_order");
  });

  it("allows SECRETARY to attach a lab PDF (marking RESULT_RECEIVED) with redacted clinical fields", async () => {
    const received = await updateExamOrder(
      secretaryActor,
      primaryOrderId,
      {
        resultAttachmentId: labAttachmentId,
        resultDate: "2026-11-28",
      },
      clientMeta,
      db,
    );

    expect(received.id).toBe(primaryOrderId);
    expect(received.status).toBe("RESULT_RECEIVED");
    expect(received.resultDate).toBe("2026-11-28");
    expect(received.resultAttachment).toEqual({
      id: labAttachmentId,
      fileName: "hemograma-completo.pdf",
      mimeType: "application/pdf",
    });
    expect(received.clinicalIndication).toBeNull();
    expect(received.resultSummary).toBeNull();
    expect(received.resultClassification).toBeNull();
    expect(received.reviewedByProfessionalId).toBeNull();
    expect(received.reviewedAt).toBeNull();
  });

  it("allows DOCTOR to review and record clinical interpretation, and cancel orders", async () => {
    const reviewed = await updateExamOrder(
      doctorActor,
      primaryOrderId,
      {
        resultSummary: "Hemoglobina 10.4 g/dL, microcitose discreta.",
        resultClassification: "ABNORMAL",
        resultDate: "2026-11-28",
        resultAttachmentId: labAttachmentId,
      },
      clientMeta,
      db,
    );

    expect(reviewed.status).toBe("REVIEWED");
    expect(reviewed.resultSummary).toBe("Hemoglobina 10.4 g/dL, microcitose discreta.");
    expect(reviewed.resultClassification).toBe("ABNORMAL");
    expect(reviewed.reviewedByProfessionalId).toBe(doctorActor.professionalId);
    expect(reviewed.reviewedAt).toBeInstanceOf(Date);
    expect(reviewed.resultAttachment?.fileName).toBe("hemograma-completo.pdf");

    const cancelled = await updateExamOrder(
      doctorActor,
      cancellableOrderId,
      {
        status: "CANCELLED",
      },
      clientMeta,
      db,
    );
    expect(cancelled.status).toBe("CANCELLED");

    await expect(
      updateExamOrder(
        doctorActor,
        cancellableOrderId,
        { resultSummary: "Tentativa após cancelamento." },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    const updateAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, primaryOrderId),
          eq(auditLogs.action, "EXAM_ORDER_UPDATED"),
        ),
      );
    expect(updateAudits).toHaveLength(2);
  });

  it("enforces role-scoped listExamOrders visibility for DOCTOR, PSYCHOLOGIST, and SECRETARY", async () => {
    const doctorList = await listExamOrders(doctorActor, { patientId }, clientMeta, db);
    expect(doctorList).toHaveLength(3);
    const doctorReviewed = doctorList.find((item) => item.id === primaryOrderId);
    expect(doctorReviewed?.resultSummary).toBe("Hemoglobina 10.4 g/dL, microcitose discreta.");
    expect(doctorReviewed?.resultClassification).toBe("ABNORMAL");
    expect(doctorReviewed?.clinicalIndication).toBe("Investigação de anemia ferropriva.");

    const psychList = await listExamOrders(psychologistActor, { patientId }, clientMeta, db);
    expect(psychList).toHaveLength(3);
    expect(psychList.find((item) => item.id === primaryOrderId)?.resultSummary).toBe(
      "Hemoglobina 10.4 g/dL, microcitose discreta.",
    );

    const secretaryList = await listExamOrders(secretaryActor, { patientId }, clientMeta, db);
    expect(secretaryList).toHaveLength(1);
    expect(secretaryList[0]?.id).toBe(pendingOrderId);
    expect(secretaryList[0]?.status).toBe("PENDING");
    expect(secretaryList[0]?.examName).toBe("TSH e T4 Livre");
    expect(secretaryList[0]?.clinicalIndication).toBeNull();
    expect(secretaryList[0]?.resultSummary).toBeNull();
    expect(secretaryList[0]?.resultClassification).toBeNull();

    const secretaryReviewedQuery = await listExamOrders(
      secretaryActor,
      { patientId, status: "REVIEWED" },
      clientMeta,
      db,
    );
    expect(secretaryReviewedQuery).toHaveLength(0);

    const viewedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "EXAM_ORDERS_VIEWED"),
        ),
      );
    expect(viewedAudits.length).toBeGreaterThanOrEqual(4);
  });

  it("enforces strict RBAC denials (403) across roles and operations", async () => {
    await expect(
      listExamOrders(adminActor, { patientId }, clientMeta, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    for (const deniedCreator of [secretaryActor, psychologistActor, adminActor]) {
      await expect(
        createExamOrder(
          deniedCreator,
          { patientId, examName: "Glicemia de Jejum" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    for (const deniedUpdater of [psychologistActor, adminActor]) {
      await expect(
        updateExamOrder(
          deniedUpdater,
          pendingOrderId,
          { resultAttachmentId: labAttachmentId },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    await expect(
      updateExamOrder(
        secretaryActor,
        pendingOrderId,
        { resultSummary: "Interpretação indevida pela recepção." },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updateExamOrder(
        secretaryActor,
        pendingOrderId,
        { resultClassification: "NORMAL", resultAttachmentId: labAttachmentId },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updateExamOrder(
        secretaryActor,
        pendingOrderId,
        { status: "CANCELLED" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("rejects unknown patients, unknown orders, cross-patient attachments, and invalid payloads", async () => {
    await expect(
      listExamOrders(doctorActor, { patientId: generateUuidV7() }, clientMeta, db),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createExamOrder(
        doctorActor,
        { patientId: generateUuidV7(), examName: "Ureia e Creatinina" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      updateExamOrder(
        doctorActor,
        generateUuidV7(),
        { status: "CANCELLED" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ExamOrderNotFoundError);

    await expect(
      updateExamOrder(
        secretaryActor,
        pendingOrderId,
        { resultAttachmentId: otherPatientAttachmentId },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    await expect(
      createExamOrder(
        doctorActor,
        { patientId, examName: "A" },
        clientMeta,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updateExamOrder(doctorActor, pendingOrderId, {}, clientMeta, db),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
