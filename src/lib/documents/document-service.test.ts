import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicSettings,
  documentShareLinks,
  encounters,
  examOrders,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { ZodError } from "zod";
import {
  createRoom,
  getAdminOverview,
  listAuditLogs,
  RoomAlreadyExistsError,
  toggleRoomActive,
} from "@/lib/admin/admin-service";
import {
  AttachmentTooLargeError,
  AttachmentUnsupportedMediaTypeError,
  downloadAttachment,
  listAttachments,
  LocalFilesystemAttachmentStorage,
  MAX_ATTACHMENT_SIZE_BYTES,
  uploadAttachment,
} from "@/lib/attachments/attachment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  createClinicalDocument,
  DocumentRevokedError,
  listClinicalDocuments,
  renderClinicalDocumentPdf,
  revokeClinicalDocument,
} from "./document-service";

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

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-document-service",
};

describe("Phase 3 Documents, Attachments & Admin integration tests (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;
  let tempStorageDir: string;
  let storage: LocalFilesystemAttachmentStorage;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let adminUserId: string;
  let secretaryUserId: string;
  let doctorUserId: string;
  let psychologistUserId: string;
  let otherPsychologistUserId: string;

  let doctorProfId: string;
  let psychologistProfId: string;
  let otherPsychologistProfId: string;

  let specialtyId: string;
  let roomId: string;
  let patientId: string;
  let encounterId: string;

  let adminActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let otherPsychologistActor: AuthActor;

  beforeAll(async () => {
    const connectionString = resolveTestDatabaseUrl();
    pool = new Pool({ connectionString });
    db = drizzle(pool, { schema });

    tempStorageDir = await mkdtemp(join(tmpdir(), "clinica-chang-att-test-"));
    storage = new LocalFilesystemAttachmentStorage(tempStorageDir);

    adminUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();
    doctorUserId = generateUuidV7();
    psychologistUserId = generateUuidV7();
    otherPsychologistUserId = generateUuidV7();

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Admin Teste",
        isActive: true,
      },
      {
        id: secretaryUserId,
        email: `sec-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Secretária Teste",
        isActive: true,
      },
      {
        id: doctorUserId,
        email: `doc-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Dra. Helena Chang",
        isActive: true,
      },
      {
        id: psychologistUserId,
        email: `psi-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Psi. Marina Costa",
        isActive: true,
      },
      {
        id: otherPsychologistUserId,
        email: `psi2-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Psi. Lucas Mendes",
        isActive: true,
      },
    ]);

    specialtyId = generateUuidV7();
    await db.insert(specialties).values({
      id: specialtyId,
      code: `US_DOC_${runSuffix}`,
      namePt: "Ultrassonografia Teste",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `US-${runSuffix.slice(0, 6)}`,
      namePt: "Sala Ultrassom Teste",
      roomType: "ULTRASOUND",
      isActive: true,
    });

    doctorProfId = generateUuidV7();
    psychologistProfId = generateUuidV7();
    otherPsychologistProfId = generateUuidV7();

    await db.insert(professionals).values([
      {
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `77${runSuffix.slice(0, 5)}`,
        councilUf: "BA",
        rqeNumber: "12345",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: "Médica — Clínica Geral e Ultrassonografia",
        isActive: true,
      },
      {
        id: psychologistProfId,
        userId: psychologistUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(0, 5)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicóloga Clínica",
        isActive: true,
      },
      {
        id: otherPsychologistProfId,
        userId: otherPsychologistUserId,
        councilType: "CRP",
        councilNumber: `03/9${runSuffix.slice(0, 4)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicólogo Clínico",
        isActive: true,
      },
    ]);

    patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: "Maria Fernanda Souza",
      socialName: "Fernanda Souza",
      birthDate: "1990-05-14",
      biologicalSex: "FEMALE",
      phone: "71999990001",
      createdBy: secretaryUserId,
    });

    encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId,
      roomId,
      queueNumber: `D-${runSuffix.slice(0, 4)}`,
      priorityLevel: "NORMAL",
      status: "IN_PROGRESS",
      checkedInBy: secretaryUserId,
    });

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `77${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychologistProfId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };

    otherPsychologistActor = {
      userId: otherPsychologistUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: otherPsychologistProfId,
      councilType: "CRP",
      councilNumber: `03/9${runSuffix.slice(0, 4)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await rm(tempStorageDir, { recursive: true, force: true });
    await pool.end();
  });

  it("creates a medical prescription document, generates a real %PDF- binary, and records audit trail", async () => {
    const created = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "PRESCRIPTION",
        body: "Tomar conforme orientação médica e retornar em 15 dias.",
        releasedForReception: false,
        items: [
          {
            medication: "Loratadina 10mg",
            dosage: "1 comprimido",
            frequency: "1x ao dia",
            duration: "10 dias",
            instructions: "Via oral, preferencialmente à noite.",
          },
        ],
      },
      CLIENT_META,
      db,
    );

    expect(created.verificationCode).toMatch(/^CC-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    expect(created.pdfSha256).toHaveLength(64);

    // Verify DOCUMENT_CREATED audit log
    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "DOCUMENT_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.patientId).toBe(patientId);

    // Render PDF as DOCTOR
    const rendered = await renderClinicalDocumentPdf(doctorActor, created.id, CLIENT_META, db);
    expect(rendered.mimeType).toBe("application/pdf");
    expect(rendered.bytes.byteLength).toBeGreaterThan(500);

    // Verify real PDF magic header "%PDF-"
    const header = Buffer.from(rendered.bytes.slice(0, 5)).toString("ascii");
    expect(header).toBe("%PDF-");

    // Verify PDF is parseable by pdf-lib
    const parsedPdf = await PDFDocument.load(rendered.bytes);
    expect(parsedPdf.getPageCount()).toBeGreaterThanOrEqual(1);

    // Verify DOCUMENT_EXPORTED audit log
    const exportAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "DOCUMENT_EXPORTED"),
        ),
      );
    expect(exportAudits).toHaveLength(1);
    expect(exportAudits[0]?.actorId).toBe(doctorUserId);

    // SECRETARY must be DENIED export for unreleased document
    await expect(
      renderClinicalDocumentPdf(secretaryActor, created.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // ADMIN must be DENIED export for clinical document
    await expect(
      renderClinicalDocumentPdf(adminActor, created.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("allows SECRETARY to list and export ONLY releasedForReception=true non-psychology documents (never clinical payload), and denies create", async () => {
    // SECRETARY cannot create
    await expect(
      createClinicalDocument(
        secretaryActor,
        {
          encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          body: "Tentativa não autorizada",
        },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // ADMIN cannot list clinical documents
    await expect(
      listClinicalDocuments(adminActor, { patientId }, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // DOCTOR creates an ultrasound report explicitly released for reception delivery
    const releasedReport = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "ULTRASOUND_REPORT",
        examTitle: "Ultrassonografia de Abdome Total",
        requestingPhysician: "Dr. Carlos Almeida",
        clinicalIndication: "Dor em hipocôndrio direito",
        technique: "Exame realizado com transdutor convexo multifrequencial.",
        findings: [
          "Fígado de dimensões normais, contornos regulares e ecotextura homogênea.",
          "Vesícula biliar normodistendida, sem cálculos.",
        ],
        impression: "Exame ultrassonográfico dentro dos limites da normalidade.",
        body: "",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    // SECRETARY lists released documents and receives ONLY safe metadata (no body/payload, no unreleased docs)
    const secretaryList = await listClinicalDocuments(
      secretaryActor,
      { patientId },
      CLIENT_META,
      db,
    );
    expect(secretaryList.some((doc) => doc.id === releasedReport.id)).toBe(true);
    expect(secretaryList.every((doc) => doc.releasedForReception === true)).toBe(true);
    expect(secretaryList.every((doc) => doc.documentType !== "PSYCHOLOGY_DECLARATION")).toBe(true);

    for (const item of secretaryList) {
      expect(item).not.toHaveProperty("payload");
      expect(item).not.toHaveProperty("body");
      expect(item).toHaveProperty("professionalName");
      expect(item).toHaveProperty("title");
    }

    const renderedForSecretary = await renderClinicalDocumentPdf(
      secretaryActor,
      releasedReport.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(renderedForSecretary.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });

  it("enforces CFM Res. 2.381/2024 CID-10 rules on MEDICAL_CERTIFICATE and renders structured PRESCRIPTION with empty body", async () => {
    // includeCid10: true WITHOUT cid10Code rejects with ZodError (mapped to 422)
    await expect(
      createClinicalDocument(
        doctorActor,
        {
          encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          body: "Atesto para os devidos fins que o paciente necessita de afastamento.",
          daysOff: 3,
          startDate: "2026-11-28",
          purpose: "Afastamento laboral",
          includeCid10: true,
        },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    // includeCid10: false strips cid10Code so it is never persisted
    const certWithoutCid = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atesto necessidade de repouso domiciliar.",
        daysOff: 2,
        includeCid10: false,
        cid10Code: "J06.9",
      },
      CLIENT_META,
      db,
    );
    expect(certWithoutCid.payload).not.toHaveProperty("cid10Code");

    // includeCid10: true WITH cid10Code succeeds and generates valid %PDF-
    const certWithCid = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atesto para os devidos fins que o paciente necessita de afastamento.\tRepouso relativo.",
        daysOff: 3,
        startDate: "2026-11-28",
        purpose: "Afastamento laboral",
        includeCid10: true,
        cid10Code: "J06.9",
      },
      CLIENT_META,
      db,
    );
    const certPdf = await renderClinicalDocumentPdf(doctorActor, certWithCid.id, CLIENT_META, db);
    expect(Buffer.from(certPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    // Structured PRESCRIPTION with items[] (including route & quantity) and empty body succeeds
    const structuredPrescription = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "PRESCRIPTION",
        body: "",
        items: [
          {
            medication: "Amoxicilina 500mg",
            dosage: "1 cápsula",
            route: "Oral",
            quantity: "21 cápsulas",
            frequency: "8/8h",
            duration: "7 dias",
            instructions: "Ingerir com água após refeições.",
          },
        ],
      },
      CLIENT_META,
      db,
    );
    const rxPdf = await renderClinicalDocumentPdf(
      doctorActor,
      structuredPrescription.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(rxPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
    const parsedRxPdf = await PDFDocument.load(rxPdf.bytes);
    expect(parsedRxPdf.getPageCount()).toBeGreaterThanOrEqual(1);

    // REFERRAL with both targetSpecialty and destination renders valid %PDF-
    const referralDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "REFERRAL",
        targetSpecialty: "Cardiologia",
        destination: "Hospital Português — Salvador/BA",
        body: "Paciente com hipertensão resistente para avaliação especializada.",
      },
      CLIENT_META,
      db,
    );
    const referralPdf = await renderClinicalDocumentPdf(
      doctorActor,
      referralDoc.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(referralPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });

  it("enforces strict CFP/CRP isolation for PSYCHOLOGY_DECLARATION", async () => {
    // DOCTOR cannot create PSYCHOLOGY_DECLARATION
    await expect(
      createClinicalDocument(
        doctorActor,
        {
          encounterId,
          documentType: "PSYCHOLOGY_DECLARATION",
          body: "Tentativa indevida por médico",
        },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // PSYCHOLOGIST creates PSYCHOLOGY_DECLARATION (even if releasedForReception=true is sent, it is forced false)
    const psyDoc = await createClinicalDocument(
      psychologistActor,
      {
        encounterId,
        documentType: "PSYCHOLOGY_DECLARATION",
        purpose: "Comprovação de comparecimento",
        attendanceDate: "2026-11-28",
        startTime: "14:00",
        endTime: "14:50",
        body: "Declaro para os devidos fins que o paciente compareceu ao atendimento psicológico.",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    // SECRETARY listing NEVER sees PSYCHOLOGY_DECLARATION even if releasedForReception=true was requested
    const secListAfterPsy = await listClinicalDocuments(
      secretaryActor,
      { patientId },
      CLIENT_META,
      db,
    );
    expect(secListAfterPsy.some((doc) => doc.id === psyDoc.id)).toBe(false);
    expect(secListAfterPsy.some((doc) => doc.documentType === "PSYCHOLOGY_DECLARATION")).toBe(
      false,
    );

    // Owner PSYCHOLOGIST can export PDF
    const renderedOwn = await renderClinicalDocumentPdf(
      psychologistActor,
      psyDoc.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(renderedOwn.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    // Another PSYCHOLOGIST without care transfer is DENIED
    await expect(
      renderClinicalDocumentPdf(otherPsychologistActor, psyDoc.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // DOCTOR, SECRETARY, and ADMIN are DENIED
    await expect(
      renderClinicalDocumentPdf(doctorActor, psyDoc.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      renderClinicalDocumentPdf(secretaryActor, psyDoc.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // DOCTOR listing documents for patient NEVER sees PSYCHOLOGY_DECLARATION
    const doctorList = await listClinicalDocuments(doctorActor, { patientId }, CLIENT_META, db);
    expect(doctorList.some((doc) => doc.documentType === "PSYCHOLOGY_DECLARATION")).toBe(false);

    // Owner PSYCHOLOGIST listing sees ONLY their own PSYCHOLOGY_DECLARATION
    const psyList = await listClinicalDocuments(psychologistActor, { patientId }, CLIENT_META, db);
    expect(psyList.some((doc) => doc.id === psyDoc.id)).toBe(true);
    expect(psyList.every((doc) => doc.documentType === "PSYCHOLOGY_DECLARATION")).toBe(true);
  });

  it("enforces Bahia/Brazil legal document upgrades (ANVISA RDC 471/2021 2-via antimicrobial, CFM 2.381/2024 & CFP 06/2019 CID-10 blocks, Acompanhamento & Ultrasound metadata)", async () => {
    // 1. ANVISA RDC nº 471/2021: Antimicrobial prescription renders >= 2 pages (1ª Via + 2ª Via)
    const antimicrobialRx = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "PRESCRIPTION",
        prescriptionCategory: "ANTIMICROBIAL",
        continuousUse: false,
        body: "Completar os 7 dias de tratamento mesmo após melhora dos sintomas.",
        items: [
          {
            medication: "Amoxicilina + Clavulanato de Potássio",
            dosage: "875mg + 125mg",
            pharmaceuticalForm: "Comprimido revestido",
            usageType: "USO_INTERNO",
            route: "Oral",
            quantity: "14 comprimidos",
            frequency: "12/12h",
            duration: "7 dias",
            instructions: "Tomar junto às refeições.",
          },
        ],
      },
      CLIENT_META,
      db,
    );
    const antimicrobialPdf = await renderClinicalDocumentPdf(
      doctorActor,
      antimicrobialRx.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(antimicrobialPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
    const parsedAntimicrobialPdf = await PDFDocument.load(antimicrobialPdf.bytes);
    expect(parsedAntimicrobialPdf.getPageCount()).toBeGreaterThanOrEqual(2);

    // 2. CFP Res. 06/2019 Art. 9º §2º: PSYCHOLOGY_DECLARATION hard-blocks includeCid10: true (422)
    await expect(
      createClinicalDocument(
        psychologistActor,
        {
          encounterId,
          documentType: "PSYCHOLOGY_DECLARATION",
          body: "Declaro comparecimento.",
          includeCid10: true,
          cid10Code: "F41.1",
        },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    // PSYCHOLOGY_DECLARATION with requesterName & followUpPeriod (no CID-10) succeeds
    const psyDeclWithMeta = await createClinicalDocument(
      psychologistActor,
      {
        encounterId,
        documentType: "PSYCHOLOGY_DECLARATION",
        requesterName: "Maria Fernanda Souza",
        followUpPeriod: "Março/2026 a Novembro/2026 (sessões semanais)",
        purpose: "Comprovação de acompanhamento psicológico",
        body: "Declaro para os devidos fins que o(a) paciente encontra-se em acompanhamento psicológico.",
      },
      CLIENT_META,
      db,
    );
    const psyDeclPdf = await renderClinicalDocumentPdf(
      psychologistActor,
      psyDeclWithMeta.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(psyDeclPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    // 3. CFM Res. 2.381/2024 Art. 4º: Declaração de Comparecimento hard-blocks includeCid10: true (422)
    await expect(
      createClinicalDocument(
        doctorActor,
        {
          encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          certificateKind: "COMPARECIMENTO",
          attendanceDate: "2026-11-28",
          startTime: "09:00",
          endTime: "10:15",
          body: "Declaro que o(a) paciente compareceu à consulta médica nesta data.",
          includeCid10: true,
          cid10Code: "J06.9",
        },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    // 4. CFM Res. 2.381/2024: Atestado de Acompanhamento renders cleanly with companion details
    const companionCert = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "MEDICAL_CERTIFICATE",
        certificateKind: "ACOMPANHAMENTO",
        companionName: "João Carlos Souza",
        companionCpf: "12345678909",
        attendanceDate: "2026-11-28",
        startTime: "08:30",
        endTime: "10:00",
        daysOff: 1,
        startDate: "2026-11-28",
        body: "Atesto para os devidos fins que o acompanhante esteve presente durante o atendimento médico.",
      },
      CLIENT_META,
      db,
    );
    const companionPdf = await renderClinicalDocumentPdf(
      doctorActor,
      companionCert.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(companionPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");

    // 5. CFM Res. 2.235/2019: Ultrasound report with examDate & equipment renders cleanly
    const usgWithMetadata = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        documentType: "ULTRASOUND_REPORT",
        examTitle: "Ultrassonografia de Tireoide",
        examDate: "2026-11-28",
        equipment: "GE Logiq P9 • Transdutor linear 12 MHz",
        findings: ["Tireoide tópica, de dimensões normais e ecotextura homogênea."],
        impression: "Estudo ultrassonográfico da tireoide sem alterações.",
        body: "",
      },
      CLIENT_META,
      db,
    );
    const usgMetaPdf = await renderClinicalDocumentPdf(
      doctorActor,
      usgWithMetadata.id,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(usgMetaPdf.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });

  it("uploads, lists, and downloads ultrasound attachments with SHA-256 verification and RBAC", async () => {
    const samplePng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

    // SECRETARY is denied upload
    await expect(
      uploadAttachment(
        secretaryActor,
        {
          patientId,
          encounterId,
          category: "ULTRASOUND_IMAGE",
          fileName: "us-abdome.png",
          mimeType: "image/png",
          data: samplePng,
        },
        CLIENT_META,
        db,
        storage,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Unsupported MIME type rejected
    await expect(
      uploadAttachment(
        doctorActor,
        {
          patientId,
          encounterId,
          fileName: "script.exe",
          mimeType: "application/x-msdownload",
          data: samplePng,
        },
        CLIENT_META,
        db,
        storage,
      ),
    ).rejects.toBeInstanceOf(AttachmentUnsupportedMediaTypeError);

    // Oversized payload rejected (> 15 MB)
    await expect(
      uploadAttachment(
        doctorActor,
        {
          patientId,
          encounterId,
          fileName: "huge.png",
          mimeType: "image/png",
          data: new Uint8Array(MAX_ATTACHMENT_SIZE_BYTES + 1),
        },
        CLIENT_META,
        db,
        storage,
      ),
    ).rejects.toBeInstanceOf(AttachmentTooLargeError);

    // Valid DOCTOR upload succeeds
    const uploaded = await uploadAttachment(
      doctorActor,
      {
        patientId,
        encounterId,
        category: "ULTRASOUND_IMAGE",
        fileName: "../evil/us-abdome-01.png",
        mimeType: "image/png",
        data: samplePng,
      },
      CLIENT_META,
      db,
      storage,
    );

    expect(uploaded.sha256Checksum).toHaveLength(64);
    expect(uploaded.fileName).toBe("us-abdome-01.png");
    expect(uploaded.storageKey).not.toContain("..");

    const listed = await listAttachments(doctorActor, { patientId, encounterId }, CLIENT_META, db);
    expect(listed.some((item) => item.id === uploaded.id)).toBe(true);

    const downloaded = await downloadAttachment(doctorActor, uploaded.id, CLIENT_META, db, storage);
    expect(Buffer.from(downloaded.data).equals(Buffer.from(samplePng))).toBe(true);

    // SECRETARY denied download
    await expect(
      downloadAttachment(secretaryActor, uploaded.id, CLIENT_META, db, storage),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("allows ADMIN to inspect audit logs, operational overview, and toggle rooms while denying non-ADMIN", async () => {
    // Non-ADMIN denied audit logs and admin overview
    await expect(listAuditLogs(doctorActor, {}, db)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(listAuditLogs(secretaryActor, {}, db)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(getAdminOverview(doctorActor, db)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      toggleRoomActive(secretaryActor, roomId, false, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // ADMIN retrieves filtered audit logs
    const auditResult = await listAuditLogs(
      adminActor,
      { action: "DOCUMENT_CREATED", actorId: doctorUserId, limit: 20, offset: 0 },
      db,
    );
    expect(auditResult.total).toBeGreaterThanOrEqual(2);
    expect(auditResult.items.every((item) => item.action === "DOCUMENT_CREATED")).toBe(true);
    // Ensure zero clinical plaintext fields exist in audit metadata
    for (const item of auditResult.items) {
      expect(item.metadata).not.toHaveProperty("body");
      expect(item.metadata).not.toHaveProperty("subjective");
    }

    // ADMIN retrieves operational overview (no clinical notes)
    const overview = await getAdminOverview(adminActor, db);
    expect(overview.specialties.some((s) => s.id === specialtyId)).toBe(true);
    expect(overview.rooms.some((r) => r.id === roomId)).toBe(true);
    expect(overview.professionals.some((p) => p.id === doctorProfId)).toBe(true);
    expect(overview.todayOperationalCounts.inProgress).toBeGreaterThanOrEqual(1);

    // ADMIN toggles room active status with audit trail
    const deactivated = await toggleRoomActive(adminActor, roomId, false, CLIENT_META, db);
    expect(deactivated.isActive).toBe(false);

    const reactivated = await toggleRoomActive(adminActor, roomId, true, CLIENT_META, db);
    expect(reactivated.isActive).toBe(true);

    const roomAuditRows = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, roomId),
          eq(auditLogs.action, "ROOM_STATUS_UPDATED"),
        ),
      );
    expect(roomAuditRows.length).toBeGreaterThanOrEqual(2);

    // Non-ADMIN denied creating a room
    await expect(
      createRoom(
        secretaryActor,
        { name: `Consultório Negado ${runSuffix}` },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // ADMIN creates a new room with fail-closed ROOM_CREATED audit log
    const newRoomName = `Consultório Alergologia ${runSuffix}`;
    const createdRoom = await createRoom(
      adminActor,
      {
        name: newRoomName,
        description: "Sala equipada para testes alérgicos",
      },
      CLIENT_META,
      db,
    );
    expect(createdRoom.namePt).toBe(newRoomName);
    expect(createdRoom.isActive).toBe(true);

    const createdRoomAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, createdRoom.id),
          eq(auditLogs.action, "ROOM_CREATED"),
        ),
      );
    expect(createdRoomAudits).toHaveLength(1);

    // Duplicate room name rejects with RoomAlreadyExistsError (409)
    await expect(
      createRoom(
        adminActor,
        { name: newRoomName },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(RoomAlreadyExistsError);
  });

  it("auto-creates PENDING exam_orders rows linked via sourceDocumentId when emitting an EXAM_REQUEST", async () => {
    const indication = "Investigação de fadiga crônica e avaliação tireoidiana.";
    const examDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "EXAM_REQUEST",
        exams: ["Hemograma Completo", "TSH"],
        body: indication,
      },
      CLIENT_META,
      db,
    );

    const linkedOrders = await db
      .select()
      .from(examOrders)
      .where(eq(examOrders.sourceDocumentId, examDoc.id));

    expect(linkedOrders).toHaveLength(2);
    expect(linkedOrders.map((o) => o.examName).sort()).toEqual(["Hemograma Completo", "TSH"]);
    for (const order of linkedOrders) {
      expect(order.status).toBe("PENDING");
      expect(order.sourceDocumentId).toBe(examDoc.id);
      expect(order.patientId).toBe(patientId);
      expect(order.encounterId).toBe(encounterId);
      expect(order.requestedByProfessionalId).toBe(doctorProfId);
      expect(order.clinicalIndication).toBe(indication);
    }
  });

  it("revokes clinical documents with RBAC, cascades revocation to share links, audits DOCUMENT_REVOKED, and blocks PDF export with 410", async () => {
    const medicalDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "PRESCRIPTION",
        body: "Prescrição emitida com erro de dosagem.",
        releasedForReception: true,
        items: [{ medication: "Dipirona 500mg", dosage: "1 comprimido" }],
      },
      CLIENT_META,
      db,
    );

    // Seed an active share link for this document
    const shareLinkId = generateUuidV7();
    const tokenHash = createHash("sha256")
      .update(`revoke-test-token-${runSuffix}-${shareLinkId}`)
      .digest("hex");
    await db.insert(documentShareLinks).values({
      id: shareLinkId,
      documentId: medicalDoc.id,
      tokenHash,
      createdByUserId: doctorUserId,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    // Short reason (< 3 chars) rejects with ZodError (422)
    await expect(
      revokeClinicalDocument(doctorActor, medicalDoc.id, { reason: "ab" }, CLIENT_META, db),
    ).rejects.toBeInstanceOf(ZodError);

    // SECRETARY, ADMIN-only, and non-owner PSYCHOLOGIST are DENIED revocation
    await expect(
      revokeClinicalDocument(
        secretaryActor,
        medicalDoc.id,
        { reason: "Tentativa indevida pela recepção" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      revokeClinicalDocument(
        adminActor,
        medicalDoc.id,
        { reason: "Tentativa indevida pelo admin" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      revokeClinicalDocument(
        psychologistActor,
        medicalDoc.id,
        { reason: "Tentativa indevida por psicóloga" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // DOCTOR revokes the medical document
    const reason = "Erro na posologia — substituído por nova receita.";
    const revoked = await revokeClinicalDocument(
      doctorActor,
      medicalDoc.id,
      { reason },
      CLIENT_META,
      db,
    );

    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(revoked.revocationReason).toBe(reason);

    // Active share links for the document are automatically revoked
    const [updatedLink] = await db
      .select()
      .from(documentShareLinks)
      .where(eq(documentShareLinks.id, shareLinkId))
      .limit(1);
    expect(updatedLink?.revokedAt).toBeInstanceOf(Date);

    // Fail-closed DOCUMENT_REVOKED audit log recorded
    const revokeAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, medicalDoc.id),
          eq(auditLogs.action, "DOCUMENT_REVOKED"),
        ),
      );
    expect(revokeAudits).toHaveLength(1);
    expect(revokeAudits[0]?.actorId).toBe(doctorUserId);
    expect(revokeAudits[0]?.patientId).toBe(patientId);

    // Subsequent PDF render throws DocumentRevokedError (410)
    await expect(
      renderClinicalDocumentPdf(doctorActor, medicalDoc.id, CLIENT_META, db),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof DocumentRevokedError && err.statusCode === 410,
    );

    // CFP/CRP strict owner-only revocation for PSYCHOLOGY_DECLARATION
    const psyDoc = await createClinicalDocument(
      psychologistActor,
      {
        encounterId,
        documentType: "PSYCHOLOGY_DECLARATION",
        body: "Declaração psicológica para teste de anulação.",
      },
      CLIENT_META,
      db,
    );

    // DOCTOR and another PSYCHOLOGIST cannot revoke owner's psychology declaration
    await expect(
      revokeClinicalDocument(
        doctorActor,
        psyDoc.id,
        { reason: "Médico tentando anular declaração psicológica" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      revokeClinicalDocument(
        otherPsychologistActor,
        psyDoc.id,
        { reason: "Outro psicólogo tentando anular" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Owner PSYCHOLOGIST can revoke their own declaration
    const revokedPsy = await revokeClinicalDocument(
      psychologistActor,
      psyDoc.id,
      { reason: "Correção de horário de comparecimento" },
      CLIENT_META,
      db,
    );
    expect(revokedPsy.revokedAt).toBeInstanceOf(Date);

    await expect(
      renderClinicalDocumentPdf(psychologistActor, psyDoc.id, CLIENT_META, db),
    ).rejects.toBeInstanceOf(DocumentRevokedError);
  });

  it("merges live clinic_settings ('default') over env defaults when rendering clinical document PDFs", async () => {
    const [previousSettings] = await db
      .select()
      .from(clinicSettings)
      .where(eq(clinicSettings.id, "default"))
      .limit(1);

    const customClinicName = `Clínica Chang Live ${runSuffix.slice(0, 6)}`;

    try {
      await db
        .insert(clinicSettings)
        .values({
          id: "default",
          clinicName: customClinicName,
          address: "Av. Central, nº 100 - Pau Brasil - BA",
          city: "Pau Brasil/BA",
          phone: "(73) 99999-1234",
          email: "contato@clinicachang.test",
          cnpj: "51.534.778/0001-11",
          cnes: "1234567",
          updatedByUserId: adminUserId,
        })
        .onConflictDoUpdate({
          target: clinicSettings.id,
          set: {
            clinicName: customClinicName,
            address: "Av. Central, nº 100 - Pau Brasil - BA",
            city: "Pau Brasil/BA",
            phone: "(73) 99999-1234",
            email: "contato@clinicachang.test",
            cnpj: "51.534.778/0001-11",
            cnes: "1234567",
            updatedByUserId: adminUserId,
            updatedAt: new Date(),
          },
        });

      const doc = await createClinicalDocument(
        doctorActor,
        {
          encounterId,
          patientId,
          documentType: "REFERRAL",
          targetSpecialty: "Endocrinologia",
          body: "Encaminho para avaliação especializada.",
        },
        CLIENT_META,
        db,
      );

      const rendered = await renderClinicalDocumentPdf(doctorActor, doc.id, CLIENT_META, db);
      const parsedPdf = await PDFDocument.load(rendered.bytes);
      expect(parsedPdf.getTitle()).toContain(customClinicName);
    } finally {
      if (previousSettings !== undefined) {
        await db
          .update(clinicSettings)
          .set({
            clinicName: previousSettings.clinicName,
            address: previousSettings.address,
            city: previousSettings.city,
            phone: previousSettings.phone,
            email: previousSettings.email,
            cnpj: previousSettings.cnpj,
            cnes: previousSettings.cnes,
            updatedByUserId: previousSettings.updatedByUserId,
            updatedAt: previousSettings.updatedAt,
          })
          .where(eq(clinicSettings.id, "default"));
      } else {
        await db.delete(clinicSettings).where(eq(clinicSettings.id, "default"));
      }
    }
  });
});
