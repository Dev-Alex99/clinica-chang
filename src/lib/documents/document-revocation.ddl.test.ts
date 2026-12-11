import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import {
  auditLogs,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  createExamOrder,
  listExamOrders,
  updateExamOrder,
} from "@/lib/clinical/exam-orders-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import {
  createClinicalDocument,
  downloadClinicalDocumentPdf,
  revokeClinicalDocument,
} from "./document-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-document-revocation",
};

describe("revokeClinicalDocument exam order cascade (A13)", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let db: AppDatabase;
  let tempStorageDir: string;
  let documentStore: LocalFilesystemObjectStore;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let secretaryUserId: string;
  let doctorUserId: string;
  let doctorProfId: string;
  let specialtyId: string;
  let roomId: string;
  let doctorActor: AuthActor;

  async function seedPatientWithEncounter(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(patients).values({
        id: patientId,
        fullName: "Joana Ribeiro Lima",
        birthDate: "1985-03-22",
        biologicalSex: "FEMALE",
        phone: "71999990002",
        createdBy: secretaryUserId,
      }),
    );

    const encounterId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(encounters).values({
        id: encounterId,
        patientId,
        professionalId: doctorProfId,
        specialtyId,
        roomId,
        queueNumber: `R-${runSuffix.slice(0, 4)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      }),
    );

    return { patientId, encounterId };
  }

  async function issueExamRequest(
    patientId: string,
    encounterId: string,
    exams: readonly string[],
  ): Promise<ClinicalDocument> {
    return createClinicalDocument(
      scope,
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "EXAM_REQUEST",
        exams: [...exams],
        body: "Investigação de anemia e função renal.",
      },
      CLIENT_META,
      documentStore,
    );
  }

  async function revokedAuditMetadata(documentId: string): Promise<unknown> {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, documentId), eq(auditLogs.action, "DOCUMENT_REVOKED")));
    expect(rows).toHaveLength(1);
    return rows[0]?.metadata;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;

    tempStorageDir = await mkdtemp(join(tmpdir(), "clinica-chang-revocation-test-"));
    documentStore = new LocalFilesystemObjectStore(
      join(tempStorageDir, "documents"),
      "test-documents",
    );

    secretaryUserId = generateUuidV7();
    doctorUserId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(users).values([
        {
          id: secretaryUserId,
          email: `sec-rev-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Secretária Revogação",
          isActive: true,
        },
        {
          id: doctorUserId,
          email: `doc-rev-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Dr. Paulo Andrade",
          isActive: true,
        },
      ]),
    );

    specialtyId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(specialties).values({
        id: specialtyId,
        code: `CG_REV_${runSuffix}`,
        namePt: "Clínica Geral Revogação",
        recordDomain: "MEDICAL",
        defaultDurationMin: 30,
        isActive: true,
      }),
    );

    roomId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(rooms).values({
        id: roomId,
        code: `RV-${runSuffix.slice(0, 6)}`,
        namePt: "Consultório Revogação",
        roomType: "GENERAL",
        isActive: true,
      }),
    );

    doctorProfId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(professionals).values({
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `66${runSuffix.slice(0, 5)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: "Médico — Clínica Geral",
        isActive: true,
      }),
    );

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `66${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await rm(tempStorageDir, { recursive: true, force: true });
    await databases.end();
  });

  it("cancels the still-pending exam orders of a revoked EXAM_REQUEST and keeps the ones with a result", async () => {
    const { patientId, encounterId } = await seedPatientWithEncounter();
    const examDoc = await issueExamRequest(patientId, encounterId, [
      "Hemograma Completo",
      "Creatinina",
      "Ferritina",
    ]);
    const otherExamDoc = await issueExamRequest(patientId, encounterId, ["Glicemia de Jejum"]);

    const issuedOrders = await listExamOrders(scope, doctorActor, { patientId }, CLIENT_META);
    const ferritina = issuedOrders.find((order) => order.examName === "Ferritina");
    if (ferritina === undefined) {
      throw new Error("Expected the Ferritina exam order to be created with the document");
    }
    await updateExamOrder(
      scope,
      doctorActor,
      ferritina.id,
      { resultSummary: "Ferritina 12 ng/mL.", resultClassification: "ABNORMAL" },
      CLIENT_META,
    );

    await revokeClinicalDocument(
      scope,
      doctorActor,
      examDoc.id,
      { reason: "Solicitação emitida para o paciente errado." },
      CLIENT_META,
    );

    const ordersAfter = await listExamOrders(scope, doctorActor, { patientId }, CLIENT_META);
    const statusByExam = Object.fromEntries(
      ordersAfter.map((order) => [order.examName, order.status]),
    );
    expect(statusByExam).toEqual({
      "Hemograma Completo": "CANCELLED",
      Creatinina: "CANCELLED",
      Ferritina: "REVIEWED",
      "Glicemia de Jejum": "PENDING",
    });

    const pendingAfter = await listExamOrders(
      scope,
      doctorActor,
      { patientId, status: "PENDING" },
      CLIENT_META,
    );
    expect(pendingAfter.map((order) => order.sourceDocumentId)).toEqual([otherExamDoc.id]);

    expect(await revokedAuditMetadata(examDoc.id)).toMatchObject({
      cancelledExamOrdersCount: 2,
      retainedExamOrdersCount: 1,
    });
  });

  it("rolls the whole revocation back when cancelling the exam orders fails", async () => {
    const { patientId, encounterId } = await seedPatientWithEncounter();
    const examDoc = await issueExamRequest(patientId, encounterId, ["Hemograma Completo", "TSH"]);

    // Make any UPDATE of this document's exam orders fail at the database level.
    const failureFunction = `fail_exam_order_cancel_${runSuffix}`;
    await db.execute(
      sql.raw(
        `CREATE FUNCTION ${failureFunction}() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF OLD.source_document_id = '${examDoc.id}'::uuid THEN
           RAISE EXCEPTION 'simulated exam order cancellation failure';
         END IF;
         RETURN NEW;
       END $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER ${failureFunction} BEFORE UPDATE ON exam_orders
       FOR EACH ROW EXECUTE FUNCTION ${failureFunction}()`,
      ),
    );

    try {
      await expect(
        revokeClinicalDocument(
          scope,
          doctorActor,
          examDoc.id,
          { reason: "Solicitação duplicada por engano." },
          CLIENT_META,
        ),
      ).rejects.toThrow();
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${failureFunction} ON exam_orders`));
      await db.execute(sql.raw(`DROP FUNCTION ${failureFunction}()`));
    }

    const orders = await listExamOrders(scope, doctorActor, { patientId }, CLIENT_META);
    expect(orders.map((order) => order.status)).toEqual(["PENDING", "PENDING"]);

    const pdf = await downloadClinicalDocumentPdf(
      scope,
      doctorActor,
      examDoc.id,
      CLIENT_META,
      documentStore,
    );
    expect(pdf.mimeType).toBe("application/pdf");

    const revokedAudits = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, examDoc.id), eq(auditLogs.action, "DOCUMENT_REVOKED")));
    expect(revokedAudits).toHaveLength(0);

    const revoked = await revokeClinicalDocument(
      scope,
      doctorActor,
      examDoc.id,
      { reason: "Solicitação duplicada por engano." },
      CLIENT_META,
    );
    expect(revoked.revokedAt).toBeInstanceOf(Date);
  });

  it("leaves exam orders untouched when revoking a document that is not an EXAM_REQUEST", async () => {
    const { patientId, encounterId } = await seedPatientWithEncounter();
    const prescription = await createClinicalDocument(
      scope,
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "PRESCRIPTION",
        body: "Uso conforme orientação.",
        items: [{ medication: "Dipirona 500mg", dosage: "1 comprimido" }],
      },
      CLIENT_META,
      documentStore,
    );
    await createExamOrder(
      scope,
      doctorActor,
      {
        patientId,
        encounterId,
        sourceDocumentId: prescription.id,
        examName: "Hemograma Completo",
      },
      CLIENT_META,
    );

    await revokeClinicalDocument(
      scope,
      doctorActor,
      prescription.id,
      { reason: "Receita emitida com erro." },
      CLIENT_META,
    );

    const orders = await listExamOrders(scope, doctorActor, { patientId }, CLIENT_META);
    expect(orders.map((order) => order.status)).toEqual(["PENDING"]);

    const metadata = await revokedAuditMetadata(prescription.id);
    expect(metadata).not.toHaveProperty("cancelledExamOrdersCount");
    expect(metadata).not.toHaveProperty("retainedExamOrdersCount");
  });
});
