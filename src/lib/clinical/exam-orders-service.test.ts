import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import {
  attachments,
  auditLogs,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { grantTestChartAccess } from "@/test/chart-access";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { grantChartAccess } from "./chart-access-service";
import { ClinicalValidationError } from "./clinical-service";
import {
  createExamOrder,
  ExamOrderNotFoundError,
  listExamOrders,
  updateExamOrder,
} from "./exam-orders-service";

describe("Exam orders service integration tests", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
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
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;

    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const psychUserId = generateUuidV7();
    const psychProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await scope.run((tx) =>
      tx.insert(users).values([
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
      ]),
    );

    await scope.run((tx) =>
      tx.insert(professionals).values([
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
      ]),
    );

    patientId = generateUuidV7();
    otherPatientId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(patients).values([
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
      ]),
    );

    labAttachmentId = generateUuidV7();
    otherPatientAttachmentId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(attachments).values([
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
      ]),
    );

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
    await grantTestChartAccess(scope, doctorActor, patientId);
    await grantTestChartAccess(scope, doctorActor, otherPatientId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates PENDING exam orders with fail-closed audit logs", async () => {
    const created = await createExamOrder(
      scope,
      doctorActor,
      {
        patientId,
        examName: "Hemograma Completo",
        examCategory: "Laboratorial",
        clinicalIndication: "Investigação de anemia ferropriva.",
      },
      clientMeta,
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
      scope,
      doctorActor,
      {
        patientId,
        examName: "TSH e T4 Livre",
        examCategory: "Endocrinologia",
        clinicalIndication: "Rastreamento de hipotireoidismo.",
      },
      clientMeta,
    );
    pendingOrderId = pendingOrder.id;

    const cancellable = await createExamOrder(
      scope,
      doctorActor,
      {
        patientId,
        examName: "Radiografia de Tórax PA e Perfil",
        examCategory: "Imagem",
        clinicalIndication: "Tosse persistente.",
      },
      clientMeta,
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
      scope,
      secretaryActor,
      primaryOrderId,
      {
        resultAttachmentId: labAttachmentId,
        resultDate: "2026-11-28",
      },
      clientMeta,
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
      scope,
      doctorActor,
      primaryOrderId,
      {
        resultSummary: "Hemoglobina 10.4 g/dL, microcitose discreta.",
        resultClassification: "ABNORMAL",
        resultDate: "2026-11-28",
        resultAttachmentId: labAttachmentId,
      },
      clientMeta,
    );

    expect(reviewed.status).toBe("REVIEWED");
    expect(reviewed.resultSummary).toBe("Hemoglobina 10.4 g/dL, microcitose discreta.");
    expect(reviewed.resultClassification).toBe("ABNORMAL");
    expect(reviewed.reviewedByProfessionalId).toBe(doctorActor.professionalId);
    expect(reviewed.reviewedAt).toBeInstanceOf(Date);
    expect(reviewed.resultAttachment?.fileName).toBe("hemograma-completo.pdf");

    const cancelled = await updateExamOrder(
      scope,
      doctorActor,
      cancellableOrderId,
      {
        status: "CANCELLED",
      },
      clientMeta,
    );
    expect(cancelled.status).toBe("CANCELLED");

    await expect(
      updateExamOrder(
        scope,
        doctorActor,
        cancellableOrderId,
        { resultSummary: "Tentativa após cancelamento." },
        clientMeta,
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

  it("enforces role-scoped listExamOrders visibility for DOCTOR and SECRETARY, denying PSYCHOLOGIST", async () => {
    // The doctor has no encounter with the patient today: the list needs a reason (spec 03, D5).
    await grantChartAccess(scope, doctorActor, { patientId, reasonCode: "EXAM_RESULT_REVIEW" }, clientMeta);
    const doctorList = await listExamOrders(scope, doctorActor, { patientId }, clientMeta);
    expect(doctorList).toHaveLength(3);
    const doctorReviewed = doctorList.find((item) => item.id === primaryOrderId);
    expect(doctorReviewed?.resultSummary).toBe("Hemoglobina 10.4 g/dL, microcitose discreta.");
    expect(doctorReviewed?.resultClassification).toBe("ABNORMAL");
    expect(doctorReviewed?.clinicalIndication).toBe("Investigação de anemia ferropriva.");

    await expect(
      listExamOrders(scope, psychologistActor, { patientId }, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const secretaryList = await listExamOrders(scope, secretaryActor, { patientId }, clientMeta);
    expect(secretaryList).toHaveLength(1);
    expect(secretaryList[0]?.id).toBe(pendingOrderId);
    expect(secretaryList[0]?.status).toBe("PENDING");
    expect(secretaryList[0]?.examName).toBe("TSH e T4 Livre");
    expect(secretaryList[0]?.clinicalIndication).toBeNull();
    expect(secretaryList[0]?.resultSummary).toBeNull();
    expect(secretaryList[0]?.resultClassification).toBeNull();

    const secretaryReviewedQuery = await listExamOrders(
      scope,
      secretaryActor,
      { patientId, status: "REVIEWED" },
      clientMeta,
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
    expect(viewedAudits.length).toBeGreaterThanOrEqual(3);
  });

  it("enforces strict RBAC denials (403) across roles and operations", async () => {
    await expect(
      listExamOrders(scope, adminActor, { patientId }, clientMeta),
    ).rejects.toBeInstanceOf(AuthorizationError);

    for (const deniedCreator of [secretaryActor, psychologistActor, adminActor]) {
      await expect(
        createExamOrder(
          scope,
          deniedCreator,
          { patientId, examName: "Glicemia de Jejum" },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    for (const deniedUpdater of [psychologistActor, adminActor]) {
      await expect(
        updateExamOrder(
          scope,
          deniedUpdater,
          pendingOrderId,
          { resultAttachmentId: labAttachmentId },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    await expect(
      updateExamOrder(
        scope,
        secretaryActor,
        pendingOrderId,
        { resultSummary: "Interpretação indevida pela recepção." },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updateExamOrder(
        scope,
        secretaryActor,
        pendingOrderId,
        { resultClassification: "NORMAL", resultAttachmentId: labAttachmentId },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      updateExamOrder(
        scope,
        secretaryActor,
        pendingOrderId,
        { status: "CANCELLED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("rejects unknown patients, unknown orders, cross-patient attachments, and invalid payloads", async () => {
    await expect(
      listExamOrders(scope, doctorActor, { patientId: generateUuidV7() }, clientMeta),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createExamOrder(
        scope,
        doctorActor,
        { patientId: generateUuidV7(), examName: "Ureia e Creatinina" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      updateExamOrder(
        scope,
        doctorActor,
        generateUuidV7(),
        { status: "CANCELLED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ExamOrderNotFoundError);

    await expect(
      updateExamOrder(
        scope,
        secretaryActor,
        pendingOrderId,
        { resultAttachmentId: otherPatientAttachmentId },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ClinicalValidationError);

    await expect(
      createExamOrder(
        scope,
        doctorActor,
        { patientId, examName: "A" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      updateExamOrder(scope, doctorActor, pendingOrderId, {}, clientMeta),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
