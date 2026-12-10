import { createHash } from "node:crypto";
import { access, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  clinicalDocumentFiles,
  clinicalDocuments,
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
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import { LocalFilesystemObjectStoreJanitor } from "@/lib/storage/local-object-store-janitor";
import { backfillMissingDocumentPdfs } from "./backfill-document-pdfs";
import { createClinicalDocument } from "./document-service";
import { reconcileOrphanDocumentObjects } from "./reconcile-document-objects";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-document-pdf-maintenance",
};

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("Document PDF maintenance: legacy backfill and orphan reconciliation", () => {
  let pool: Pool;
  let db: AppDatabase;
  let storageDir: string;
  let store: LocalFilesystemObjectStore;
  let janitor: LocalFilesystemObjectStoreJanitor;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  let encounterId: string;
  let patientId: string;
  let doctorActor: AuthActor;
  let verificationSequence = 0;

  async function insertLegacyDocument(): Promise<string> {
    verificationSequence += 1;
    const id = generateUuidV7();
    await db.insert(clinicalDocuments).values({
      id,
      encounterId,
      patientId,
      professionalId: doctorActor.professionalId ?? "",
      documentType: "MEDICAL_CERTIFICATE",
      payload: { schemaVersion: 1, body: "Atestado antigo", releasedForReception: true },
      verificationCode: `CC-M${verificationSequence}${runSuffix.slice(0, 2).toUpperCase()}-${runSuffix.slice(2, 6).toUpperCase()}`,
      pdfSha256: "b".repeat(64),
      issuedAt: new Date("2026-02-10T12:00:00.000Z"),
    });
    return id;
  }

  async function issueDocument(): Promise<string> {
    const created = await createClinicalDocument(
      doctorActor,
      {
        encounterId,
        patientId,
        documentType: "MEDICAL_CERTIFICATE",
        body: "Atesto para os devidos fins.",
        releasedForReception: true,
      },
      CLIENT_META,
      store,
      db,
    );
    return created.id;
  }

  async function snapshotArchive(documentIds: readonly string[]) {
    const files = await db
      .select({
        id: clinicalDocumentFiles.id,
        documentId: clinicalDocumentFiles.documentId,
        kind: clinicalDocumentFiles.kind,
        storageKey: clinicalDocumentFiles.storageKey,
        sha256: clinicalDocumentFiles.sha256,
      })
      .from(clinicalDocumentFiles)
      .where(inArray(clinicalDocumentFiles.documentId, [...documentIds]))
      .orderBy(clinicalDocumentFiles.id);
    const audits = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          inArray(auditLogs.resourceId, [...documentIds]),
          eq(auditLogs.action, "DOCUMENT_PDF_BACKFILLED"),
        ),
      );
    const storedHashes = await Promise.all(
      files.map(async (file) => sha256Hex(await store.get(file.storageKey))),
    );
    return { files, auditCount: audits.length, storedHashes };
  }

  const TWO_HOURS_AGO = new Date(Date.now() - 2 * 60 * 60 * 1000);

  /** Writes the object a failed issue transaction leaves behind: stored, never referenced. */
  async function leaveOrphanObject(modifiedAt: Date): Promise<string> {
    const key = `documents/${generateUuidV7()}/issued.pdf`;
    await store.putImmutable(key, new TextEncoder().encode("%PDF-1.7 orphan"), "application/pdf");
    await utimes(join(storageDir, key), modifiedAt, modifiedAt);
    return key;
  }

  async function issueOldReferencedObject(): Promise<{ documentId: string; key: string; sha256: string }> {
    const documentId = await issueDocument();
    const [file] = await db
      .select({ key: clinicalDocumentFiles.storageKey, sha256: clinicalDocumentFiles.sha256 })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.documentId, documentId));
    if (file === undefined) {
      throw new Error("Issued PDF file row missing");
    }
    await utimes(join(storageDir, file.key), TWO_HOURS_AGO, TWO_HOURS_AGO);
    return { documentId, ...file };
  }

  async function objectExists(key: string): Promise<boolean> {
    try {
      await access(join(storageDir, key));
      return true;
    } catch {
      return false;
    }
  }

  async function orphanDeletionAudits(key: string): Promise<number> {
    const rows = await db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(eq(auditLogs.action, "DOCUMENT_ORPHAN_OBJECT_DELETED"));
    return rows.filter(
      (row) =>
        typeof row.metadata === "object" &&
        row.metadata !== null &&
        "storageKey" in row.metadata &&
        row.metadata.storageKey === key,
    ).length;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    await db.insert(users).values([
      {
        id: doctorUserId,
        email: `doc-maint-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Dr. Paulo Maintenance",
      },
      {
        id: secretaryUserId,
        email: `sec-maint-${runSuffix}@clinicachang.test`,
        passwordHash: "scrypt$test$hash",
        fullName: "Secretária Maintenance",
      },
    ]);

    const specialtyId = generateUuidV7();
    await db.insert(specialties).values({
      id: specialtyId,
      code: `MNT_${runSuffix}`,
      namePt: "Clínica Geral Manutenção",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
    });

    const roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `MN-${runSuffix.slice(0, 6)}`,
      namePt: "Consultório Manutenção",
      roomType: "GENERAL",
    });

    const doctorProfId = generateUuidV7();
    const councilNumber = `66${runSuffix.slice(0, 5)}`;
    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: "Médico — Clínica Geral",
    });

    patientId = generateUuidV7();
    await db.insert(patients).values({
      id: patientId,
      fullName: "Marcos Antônio Reis",
      birthDate: "1979-03-12",
      biologicalSex: "MALE",
      phone: "73988881111",
      createdBy: secretaryUserId,
    });

    encounterId = generateUuidV7();
    await db.insert(encounters).values({
      id: encounterId,
      patientId,
      professionalId: doctorProfId,
      specialtyId,
      roomId,
      queueNumber: `M-${runSuffix.slice(0, 4)}`,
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
  });

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-pdf-maintenance-"));
    store = new LocalFilesystemObjectStore(storageDir, "test-documents");
    janitor = new LocalFilesystemObjectStoreJanitor(storageDir, "test-documents");
    return async () => {
      await rm(storageDir, { recursive: true, force: true });
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  describe("legacy backfill", () => {
    it("archives each legacy document once; running it again right away changes nothing", async () => {
      const legacyIds = [await insertLegacyDocument(), await insertLegacyDocument()];

      const scope = { documentIds: legacyIds };
      const firstRun = await backfillMissingDocumentPdfs(store, db, scope);
      const afterFirst = await snapshotArchive(legacyIds);
      const secondRun = await backfillMissingDocumentPdfs(store, db, scope);
      const afterSecond = await snapshotArchive(legacyIds);

      expect(firstRun.backfilled).toEqual(expect.arrayContaining(legacyIds));
      expect(afterFirst.files.map((file) => file.kind)).toEqual([
        "LEGACY_REGENERATED_PDF",
        "LEGACY_REGENERATED_PDF",
      ]);
      expect(afterFirst.auditCount).toBe(2);
      expect(afterFirst.storedHashes).toEqual(afterFirst.files.map((file) => file.sha256));

      expect(secondRun).toEqual({ backfilled: [], failed: [] });
      expect(afterSecond).toEqual(afterFirst);
    });

    it("adopts the object an interrupted run already stored when it is exactly the rendered PDF", async () => {
      const legacyId = await insertLegacyDocument();
      // The run dies after storing the object and before recording its row.
      const crashingStore: ImmutableObjectStore = {
        bucketName: store.bucketName,
        get: (key) => store.get(key),
        putImmutable: async (key, bytes, contentType) => {
          await store.putImmutable(key, bytes, contentType);
          throw new Error("process killed");
        },
      };
      const interrupted = await backfillMissingDocumentPdfs(crashingStore, db, { documentIds: [legacyId] });

      const run = await backfillMissingDocumentPdfs(store, db, { documentIds: [legacyId] });
      const archive = await snapshotArchive([legacyId]);

      expect(interrupted.failed.map((failure) => failure.documentId)).toEqual([legacyId]);
      expect(run).toEqual({ backfilled: [legacyId], failed: [] });
      expect(archive.files).toHaveLength(1);
      expect(archive.storedHashes).toEqual([archive.files[0]?.sha256]);
      expect(archive.auditCount).toBe(1);
    });

    it("never adopts an object that differs from the rendered PDF, such as a truncated write", async () => {
      const legacyId = await insertLegacyDocument();
      await store.putImmutable(
        `documents/${legacyId}/legacy-regenerated.pdf`,
        new TextEncoder().encode("%PDF-1.7 trunc"),
        "application/pdf",
      );

      const run = await backfillMissingDocumentPdfs(store, db, { documentIds: [legacyId] });
      const archive = await snapshotArchive([legacyId]);

      expect(run).toEqual({
        backfilled: [],
        failed: [{ documentId: legacyId, errorName: "StoredObjectMismatchError" }],
      });
      expect(archive.files).toEqual([]);
      expect(archive.auditCount).toBe(0);
    });
  });

  describe("orphan reconciliation", () => {
    it("lists the objects without a file row and deletes nothing without apply", async () => {
      const referenced = await issueOldReferencedObject();
      const orphanKey = await leaveOrphanObject(TWO_HOURS_AGO);

      const report = await reconcileOrphanDocumentObjects(janitor, { apply: false }, db);

      expect(report.orphans.map((orphan) => orphan.key)).toEqual([orphanKey]);
      expect(report.deleted).toEqual([]);
      expect(await objectExists(orphanKey)).toBe(true);
      expect(await objectExists(referenced.key)).toBe(true);
      expect(await orphanDeletionAudits(orphanKey)).toBe(0);
    });

    it("with apply deletes only the orphans, audits each one, and never touches a referenced object", async () => {
      const referenced = await issueOldReferencedObject();
      const orphanKey = await leaveOrphanObject(TWO_HOURS_AGO);

      const report = await reconcileOrphanDocumentObjects(janitor, { apply: true }, db);

      expect(report.deleted).toEqual([orphanKey]);
      expect(await objectExists(orphanKey)).toBe(false);
      expect(sha256Hex(await store.get(referenced.key))).toBe(referenced.sha256);
      expect(await orphanDeletionAudits(orphanKey)).toBe(1);

      const rerun = await reconcileOrphanDocumentObjects(janitor, { apply: true }, db);
      expect(rerun.orphans).toEqual([]);
      expect(rerun.deleted).toEqual([]);
    });

    it("leaves recent unreferenced objects alone, since their issue transaction may still commit", async () => {
      const inFlightKey = await leaveOrphanObject(new Date());

      const report = await reconcileOrphanDocumentObjects(janitor, { apply: true }, db);

      expect(report.orphans).toEqual([]);
      expect(report.recentUnreferenced).toBe(1);
      expect(await objectExists(inFlightKey)).toBe(true);
    });
  });
});
