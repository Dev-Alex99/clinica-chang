import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicalDocuments,
  documentShareLinks,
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
import { createClinicalDocument } from "./document-service";
import {
  createDocumentShareLink,
  DocumentRevokedError,
  DocumentShareGoneError,
  DocumentShareMissingCpfError,
  DocumentSharePinMismatchError,
  downloadSharedDocumentPdf,
  getPublicDocumentShareMeta,
  MAX_SHARE_FAILED_ATTEMPTS,
} from "./share-service";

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

function generateUniqueNumericCpf(seedHex: string): string {
  // Derive 11 numeric digits ending in "4821" for deterministic PIN verification tests
  const numericSeed = BigInt(`0x${seedHex}`).toString(10).padStart(7, "0").slice(-7);
  return `${numericSeed}4821`;
}

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-share-service",
};

describe("CPF-Protected Document Share Links integration tests (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;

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
  let patientWithCpfId: string;
  let patientWithoutCpfId: string;
  let encounterWithCpfId: string;
  let encounterWithoutCpfId: string;

  let adminActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let otherPsychologistActor: AuthActor;

  const patientCpfLast4 = "4821";

  beforeAll(async () => {
    pool = new Pool({ connectionString: resolveTestDatabaseUrl() });
    db = drizzle(pool, { schema });

    adminUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();
    doctorUserId = generateUuidV7();
    psychologistUserId = generateUuidV7();
    otherPsychologistUserId = generateUuidV7();

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin-shr-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Admin Share",
        isActive: true,
      },
      {
        id: secretaryUserId,
        email: `sec-shr-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Secretária Share",
        isActive: true,
      },
      {
        id: doctorUserId,
        email: `doc-shr-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Dra. Helena Chang",
        isActive: true,
      },
      {
        id: psychologistUserId,
        email: `psi-shr-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Psi. Marina Costa",
        isActive: true,
      },
      {
        id: otherPsychologistUserId,
        email: `psi2-shr-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Psi. Lucas Mendes",
        isActive: true,
      },
    ]);

    specialtyId = generateUuidV7();
    await db.insert(specialties).values({
      id: specialtyId,
      code: `SHR_${runSuffix}`,
      namePt: "Clínica Geral Share",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `SH-${runSuffix.slice(0, 6)}`,
      namePt: "Consultório Share",
      roomType: "GENERAL",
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
        councilNumber: `66${runSuffix.slice(0, 5)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: "Médica — Clínica Geral",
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
        councilNumber: `03/8${runSuffix.slice(0, 4)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicólogo Clínico",
        isActive: true,
      },
    ]);

    patientWithCpfId = generateUuidV7();
    patientWithoutCpfId = generateUuidV7();
    const uniqueCpf = generateUniqueNumericCpf(runSuffix);

    await db.insert(patients).values([
      {
        id: patientWithCpfId,
        fullName: "Carlos Eduardo Oliveira",
        socialName: null,
        cpf: uniqueCpf,
        birthDate: "1985-03-20",
        biologicalSex: "MALE",
        phone: "71999990100",
        createdBy: secretaryUserId,
      },
      {
        id: patientWithoutCpfId,
        fullName: "Ana Paula Sem Cpf",
        socialName: null,
        cpf: null,
        birthDate: "1992-08-11",
        biologicalSex: "FEMALE",
        phone: "71999990101",
        createdBy: secretaryUserId,
      },
    ]);

    encounterWithCpfId = generateUuidV7();
    encounterWithoutCpfId = generateUuidV7();

    await db.insert(encounters).values([
      {
        id: encounterWithCpfId,
        patientId: patientWithCpfId,
        professionalId: doctorProfId,
        specialtyId,
        roomId,
        queueNumber: `S-${runSuffix.slice(0, 4)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
      {
        id: encounterWithoutCpfId,
        patientId: patientWithoutCpfId,
        professionalId: doctorProfId,
        specialtyId,
        roomId,
        queueNumber: `N-${runSuffix.slice(0, 4)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      },
    ]);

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
      councilNumber: `66${runSuffix.slice(0, 5)}`,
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
      councilNumber: `03/8${runSuffix.slice(0, 4)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates a SHA-256 hashed share link, exposes only safe public metadata, and downloads real PDF after CPF PIN verification", async () => {
    const doc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "PRESCRIPTION",
        title: "Receita Controle Alérgico",
        body: "Uso contínuo por 30 dias.",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    const share = await createDocumentShareLink(doctorActor, doc.id, {}, CLIENT_META, db);
    expect(share.token.length).toBeGreaterThanOrEqual(40);
    expect(share.path).toBe(`/documento/${share.token}`);
    expect(share.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71 * 60 * 60 * 1000);

    // Database stores ONLY sha256(token), never the raw token
    const expectedHash = createHash("sha256").update(share.token).digest("hex");
    const [storedLink] = await db
      .select()
      .from(documentShareLinks)
      .where(eq(documentShareLinks.id, share.id))
      .limit(1);
    expect(storedLink?.tokenHash).toBe(expectedHash);
    expect(storedLink?.tokenHash).not.toBe(share.token);

    // Audit event recorded
    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, share.id),
          eq(auditLogs.action, "DOCUMENT_SHARE_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(1);
    expect(createdAudits[0]?.metadata).not.toHaveProperty("token");

    // Public metadata exposes ONLY safe fields (no full name, CPF, or clinical body)
    const meta = await getPublicDocumentShareMeta(share.token, db);
    expect(meta.valid).toBe(true);
    expect(meta.documentType).toBe("PRESCRIPTION");
    expect(meta.title).toBe("Receita Controle Alérgico");
    expect(meta.patientInitials).toBe("C. E. O.");
    expect(meta.clinicName.length).toBeGreaterThan(0);
    expect(meta).not.toHaveProperty("fullName");
    expect(meta).not.toHaveProperty("cpf");
    expect(meta).not.toHaveProperty("body");
    expect(meta).not.toHaveProperty("payload");

    // Invalid cpfLast4 format rejects with ZodError
    await expect(
      downloadSharedDocumentPdf(share.token, "12", CLIENT_META, db),
    ).rejects.toBeInstanceOf(ZodError);

    // Wrong PIN rejects with 403 and commits failedAttempts increment + audit
    await expect(
      downloadSharedDocumentPdf(share.token, "0000", CLIENT_META, db),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof DocumentSharePinMismatchError &&
        err.statusCode === 403 &&
        err.userMessagePtBr === "Dígitos do CPF incorretos.",
    );

    const [afterFail] = await db
      .select()
      .from(documentShareLinks)
      .where(eq(documentShareLinks.id, share.id))
      .limit(1);
    expect(afterFail?.failedAttempts).toBe(1);

    // Correct PIN downloads real %PDF- and increments accessCount + audit
    const downloaded = await downloadSharedDocumentPdf(
      share.token,
      patientCpfLast4,
      CLIENT_META,
      db,
    );
    expect(Buffer.from(downloaded.pdfBytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
    expect(downloaded.filename).toMatch(/^clinica-chang-prescription-CC-.*\.pdf$/);
    const parsedPdf = await PDFDocument.load(downloaded.pdfBytes);
    expect(parsedPdf.getPageCount()).toBeGreaterThanOrEqual(1);

    const [afterSuccess] = await db
      .select()
      .from(documentShareLinks)
      .where(eq(documentShareLinks.id, share.id))
      .limit(1);
    expect(afterSuccess?.accessCount).toBe(1);

    const downloadAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, share.id),
          eq(auditLogs.action, "DOCUMENT_SHARE_DOWNLOADED"),
        ),
      );
    expect(downloadAudits).toHaveLength(1);
  });

  it("enforces RBAC: SECRETARY only on releasedForReception=true non-psychology docs; PSYCHOLOGY_DECLARATION strictly owning CRP psychologist", async () => {
    const unreleasedMedicalDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atesto necessidade de repouso.",
        releasedForReception: false,
      },
      CLIENT_META,
      db,
    );

    const releasedMedicalDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "EXAM_REQUEST",
        exams: ["Hemograma completo"],
        body: "Rotina anual.",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    const psyDoc = await createClinicalDocument(
      psychologistActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "PSYCHOLOGY_DECLARATION",
        body: "Declaro comparecimento ao atendimento psicológico.",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    // SECRETARY denied on unreleased medical doc and on PSYCHOLOGY_DECLARATION
    await expect(
      createDocumentShareLink(secretaryActor, unreleasedMedicalDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createDocumentShareLink(secretaryActor, psyDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // ADMIN denied on all clinical documents
    await expect(
      createDocumentShareLink(adminActor, releasedMedicalDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // SECRETARY allowed on releasedForReception=true medical doc
    const secShare = await createDocumentShareLink(
      secretaryActor,
      releasedMedicalDoc.id,
      { expiresInHours: 24 },
      CLIENT_META,
      db,
    );
    expect(secShare.path).toBe(`/documento/${secShare.token}`);

    // DOCTOR and other PSYCHOLOGIST denied on PSYCHOLOGY_DECLARATION
    await expect(
      createDocumentShareLink(doctorActor, psyDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createDocumentShareLink(otherPsychologistActor, psyDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Owning CRP PSYCHOLOGIST allowed on own PSYCHOLOGY_DECLARATION
    const psyShare = await createDocumentShareLink(
      psychologistActor,
      psyDoc.id,
      {},
      CLIENT_META,
      db,
    );
    expect(psyShare.path).toBe(`/documento/${psyShare.token}`);
  });

  it("rejects patients without CPF (422), revoked documents (410), expired/revoked links (410), and locks out after 5 failed attempts (410)", async () => {
    // Patient without CPF -> 422 DocumentShareMissingCpfError
    const noCpfDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithoutCpfId,
        patientId: patientWithoutCpfId,
        documentType: "PRESCRIPTION",
        body: "Dipirona 500mg se dor.",
        releasedForReception: true,
      },
      CLIENT_META,
      db,
    );

    await expect(
      createDocumentShareLink(doctorActor, noCpfDoc.id, {}, CLIENT_META, db),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof DocumentShareMissingCpfError &&
        err.statusCode === 422 &&
        err.userMessagePtBr === "Paciente não possui CPF cadastrado para proteção do link.",
    );

    // Revoked document -> 410 DocumentRevokedError
    const revokedDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "PRESCRIPTION",
        body: "Receita posteriormente revogada.",
      },
      CLIENT_META,
      db,
    );
    await db
      .update(clinicalDocuments)
      .set({ revokedAt: new Date(), revocationReason: "Erro de digitação" })
      .where(eq(clinicalDocuments.id, revokedDoc.id));

    await expect(
      createDocumentShareLink(doctorActor, revokedDoc.id, {}, CLIENT_META, db),
    ).rejects.toBeInstanceOf(DocumentRevokedError);

    // Brute-force lockout after MAX_SHARE_FAILED_ATTEMPTS (5)
    const lockDoc = await createClinicalDocument(
      doctorActor,
      {
        encounterId: encounterWithCpfId,
        patientId: patientWithCpfId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atestado para teste de bloqueio.",
      },
      CLIENT_META,
      db,
    );
    const lockShare = await createDocumentShareLink(doctorActor, lockDoc.id, {}, CLIENT_META, db);

    for (let attempt = 1; attempt <= MAX_SHARE_FAILED_ATTEMPTS; attempt += 1) {
      await expect(
        downloadSharedDocumentPdf(lockShare.token, "9999", CLIENT_META, db),
      ).rejects.toBeInstanceOf(DocumentSharePinMismatchError);
    }

    // 6th attempt (even with correct PIN!) and metadata check must both return 410
    await expect(
      downloadSharedDocumentPdf(lockShare.token, patientCpfLast4, CLIENT_META, db),
    ).rejects.toBeInstanceOf(DocumentShareGoneError);
    await expect(getPublicDocumentShareMeta(lockShare.token, db)).rejects.toBeInstanceOf(
      DocumentShareGoneError,
    );

    const failedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, lockShare.id),
          eq(auditLogs.action, "DOCUMENT_SHARE_FAILED"),
        ),
      );
    expect(failedAudits).toHaveLength(MAX_SHARE_FAILED_ATTEMPTS);

    // Expired link -> 410
    const expiredShare = await createDocumentShareLink(
      doctorActor,
      lockDoc.id,
      {},
      CLIENT_META,
      db,
    );
    await db
      .update(documentShareLinks)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(documentShareLinks.id, expiredShare.id));

    await expect(getPublicDocumentShareMeta(expiredShare.token, db)).rejects.toBeInstanceOf(
      DocumentShareGoneError,
    );
    await expect(
      downloadSharedDocumentPdf(expiredShare.token, patientCpfLast4, CLIENT_META, db),
    ).rejects.toBeInstanceOf(DocumentShareGoneError);
  });
});
