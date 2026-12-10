import { createHash } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PDFDocument } from "pdf-lib";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinics,
  clinicalDocumentFiles,
  clinicalDocuments,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { backfillMissingDocumentPdfs } from "./backfill-document-pdfs";
import { createClinicalDocument, downloadClinicalDocumentPdf } from "./document-service";
import { DocumentPdfIntegrityError, DocumentPdfNotStoredError } from "./issued-document-pdf";
import {
  createDocumentShareLink,
  downloadSharedDocumentPdf,
  getPublicDocumentShareMeta,
} from "./share-service";

type ClinicRow = typeof clinics.$inferSelect;

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-issued-document-pdf",
};

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("Issued document PDFs are stored once and served byte for byte", () => {
  let pool: Pool;
  let db: AppDatabase;
  let storageDir: string;
  let store: LocalFilesystemObjectStore;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const cpfLast4 = "7351";

  let encounterId: string;
  let patientId: string;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;

  async function issueReleasedPrescription(): Promise<{ id: string; pdfSha256: string | null }> {
    return createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "PRESCRIPTION",
        body: "Tomar conforme orientação médica.",
        releasedForReception: true,
        items: [{ medication: "Loratadina 10mg", frequency: "1x ao dia" }],
      },
      CLIENT_META,
      store,
      db,
    );
  }

  async function downloadShared(documentId: string): Promise<Uint8Array> {
    const share = await createDocumentShareLink(doctorActor, documentId, {}, CLIENT_META, db);
    const { pdfBytes } = await downloadSharedDocumentPdf(share.token, cpfLast4, CLIENT_META, store, db);
    return pdfBytes;
  }

  /** Edits the branding of clinic nº 1, where this suite's unscoped services issue documents. */
  async function setClinicSettings(values: {
    clinicName: string;
    address: string;
    city: string;
  }): Promise<void> {
    await db
      .update(clinics)
      .set({ displayName: values.clinicName, addressStreet: values.address, city: values.city })
      .where(eq(clinics.id, LEGACY_CLINIC_ID));
  }

  async function restoreClinicSettings(previous: ClinicRow | undefined): Promise<void> {
    if (previous !== undefined) {
      await db.update(clinics).set(previous).where(eq(clinics.id, LEGACY_CLINIC_ID));
    }
  }

  async function auditActionsFor(documentId: string, action: string): Promise<number> {
    const rows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, documentId), eq(auditLogs.action, action)));
    return rows.length;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-issued-pdf-"));
    store = new LocalFilesystemObjectStore(storageDir, "test-documents");

    const doctorUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc-pdf-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Dra. Helena Chang",
      },
      {
        id: secretaryUserId,
        email: `sec-pdf-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Secretária PDF",
      },
    ]);

    const specialtyId = generateUuidV7();
    await db.insert(specialties).values({
      id: specialtyId,
      code: `PDF_${runSuffix}`,
      namePt: "Clínica Geral PDF",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
    });

    const roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `PD-${runSuffix.slice(0, 6)}`,
      namePt: "Consultório PDF",
      roomType: "GENERAL",
    });

    const doctorProfId = generateUuidV7();
    const councilNumber = `55${runSuffix.slice(0, 5)}`;
    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: "Médica — Clínica Geral",
    });

    patientId = generateUuidV7();
    const cpfSeed = BigInt(`0x${runSuffix}`).toString(10).padStart(7, "0").slice(-7);
    await db.insert(patients).values({
      id: patientId,
      fullName: "Joana Pereira Lima",
      birthDate: "1985-09-30",
      biologicalSex: "FEMALE",
      cpf: `${cpfSeed}${cpfLast4}`,
      phone: "71988887777",
      addressStreet: "Rua das Acácias",
      addressNumber: "45",
      addressCity: "Pau Brasil",
      addressUf: "BA",
      addressCep: "45890000",
      createdBy: secretaryUserId,
    });

    encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId,
      roomId,
      queueNumber: `P-${runSuffix.slice(0, 4)}`,
      priorityLevel: "NORMAL",
      status: "IN_PROGRESS",
      checkedInBy: secretaryUserId,
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber,
      councilActive: true,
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
  });

  afterAll(async () => {
    await rm(storageDir, { recursive: true, force: true });
    await pool.end();
  });

  it("serves the doctor, reception and shared-link downloads the exact bytes hashed at issue", async () => {
    const created = await issueReleasedPrescription();

    const forDoctor = await downloadClinicalDocumentPdf(doctorActor, created.id, CLIENT_META, store, db);
    const forReception = await downloadClinicalDocumentPdf(secretaryActor, created.id, CLIENT_META, store, db);
    const forPatient = await downloadShared(created.id);

    expect(sha256Hex(forDoctor.bytes)).toBe(created.pdfSha256);
    expect(forDoctor.sha256).toBe(created.pdfSha256);
    expect(forDoctor.fileKind).toBe("ISSUED_PDF");
    expect(sha256Hex(forReception.bytes)).toBe(created.pdfSha256);
    expect(sha256Hex(forPatient)).toBe(created.pdfSha256);
  });

  it("keeps serving the issued bytes after the clinic settings and the patient address change", async () => {
    const created = await issueReleasedPrescription();
    const before = await downloadClinicalDocumentPdf(doctorActor, created.id, CLIENT_META, store, db);

    const [previousSettings] = await db.select().from(clinics).where(eq(clinics.id, LEGACY_CLINIC_ID));
    try {
      const changedName = `Clínica Nova ${runSuffix}`;
      await setClinicSettings({ clinicName: changedName, address: "Av. Nova, 1", city: "Itabuna/BA" });
      await db
        .update(patients)
        .set({ addressStreet: "Travessa Mudou", addressNumber: "999", addressCity: "Itabuna" })
        .where(eq(patients.id, patientId));

      const after = await downloadClinicalDocumentPdf(doctorActor, created.id, CLIENT_META, store, db);
      const shared = await downloadShared(created.id);

      expect(Buffer.from(after.bytes).equals(Buffer.from(before.bytes))).toBe(true);
      expect(Buffer.from(shared).equals(Buffer.from(before.bytes))).toBe(true);

      // A document issued from now on does pick up the new settings.
      const reissued = await issueReleasedPrescription();
      const reissuedPdf = await downloadClinicalDocumentPdf(doctorActor, reissued.id, CLIENT_META, store, db);
      const parsed = await PDFDocument.load(reissuedPdf.bytes);
      expect(parsed.getTitle()).toContain(changedName);
    } finally {
      await restoreClinicSettings(previousSettings);
    }
  });

  it("names the clinic from its branding on the shared-link page, not from the environment", async () => {
    const created = await issueReleasedPrescription();
    const share = await createDocumentShareLink(doctorActor, created.id, {}, CLIENT_META, db);

    const [previousSettings] = await db.select().from(clinics).where(eq(clinics.id, LEGACY_CLINIC_ID));
    try {
      const configuredName = `Clínica Configurada ${runSuffix}`;
      await setClinicSettings({ clinicName: configuredName, address: "Av. Central, 10", city: "Pau Brasil/BA" });

      const meta = await getPublicDocumentShareMeta(share.token, db);

      expect(meta.clinicName).toBe(configuredName);
    } finally {
      await restoreClinicSettings(previousSettings);
    }
  });

  it("refuses to serve tampered bytes with a pt-BR 500 and audits the integrity failure", async () => {
    const created = await issueReleasedPrescription();
    const [file] = await db
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.documentId, created.id));
    if (file === undefined) {
      throw new Error("Issued PDF file row missing");
    }
    const path = join(storageDir, file.storageKey);
    await chmod(path, 0o644);
    await writeFile(path, "%PDF-1.7 forged content");

    const isIntegrityFailure = (error: unknown): boolean =>
      error instanceof DocumentPdfIntegrityError &&
      error.statusCode === 500 &&
      error.userMessagePtBr === "Falha de integridade do documento. Contate o administrador.";

    await expect(
      downloadClinicalDocumentPdf(doctorActor, created.id, CLIENT_META, store, db),
    ).rejects.toSatisfy(isIntegrityFailure);
    await expect(downloadShared(created.id)).rejects.toSatisfy(isIntegrityFailure);

    expect(await auditActionsFor(created.id, "DOCUMENT_PDF_INTEGRITY_FAILED")).toBe(2);
    expect(await auditActionsFor(created.id, "DOCUMENT_EXPORTED")).toBe(0);
  });

  it("answers 409 for a document without a stored file until the backfill archives it once", async () => {
    const legacyId = generateUuidV7();
    await db.insert(clinicalDocuments).values({
      id: legacyId,
      encounterId,
      patientId,
      professionalId: doctorActor.professionalId ?? "",
      documentType: "PRESCRIPTION",
      payload: { schemaVersion: 1, body: "Receita antiga", releasedForReception: true },
      verificationCode: `CC-LG${runSuffix.slice(0, 2).toUpperCase()}-${runSuffix.slice(2, 6).toUpperCase()}`,
      pdfSha256: "a".repeat(64),
      issuedAt: new Date("2026-01-15T12:00:00.000Z"),
    });

    await expect(
      downloadClinicalDocumentPdf(doctorActor, legacyId, CLIENT_META, store, db),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof DocumentPdfNotStoredError &&
        error.statusCode === 409 &&
        error.userMessagePtBr ===
          "O PDF deste documento ainda não foi arquivado. Contate o administrador.",
    );

    const firstRun = await backfillMissingDocumentPdfs(store, db, { documentIds: [legacyId] });
    const secondRun = await backfillMissingDocumentPdfs(store, db, { documentIds: [legacyId] });

    expect(firstRun.backfilled).toContain(legacyId);
    expect(secondRun.backfilled).not.toContain(legacyId);
    expect(await auditActionsFor(legacyId, "DOCUMENT_PDF_BACKFILLED")).toBe(1);

    const downloaded = await downloadClinicalDocumentPdf(doctorActor, legacyId, CLIENT_META, store, db);
    expect(downloaded.fileKind).toBe("LEGACY_REGENERATED_PDF");
    expect(Buffer.from(downloaded.bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
    expect(downloaded.sha256).not.toBe("a".repeat(64));
  });
});
