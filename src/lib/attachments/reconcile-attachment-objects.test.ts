import { access, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { auditLogs } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { ClinicId } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { reconcileOrphanAttachmentObjects } from "@/lib/documents/reconcile-document-objects";
import { LocalFilesystemObjectStoreJanitor } from "@/lib/storage/local-object-store-janitor";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { LocalFilesystemAttachmentStorage, uploadAttachment } from "./attachment-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-reconcile-attachments",
};
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const TWO_HOURS_AGO = new Date(Date.now() - 2 * 60 * 60 * 1000);

describe("Attachment orphan object reconciliation", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let doctorOfA: AuthActor;
  let storageDir: string;
  let storage: LocalFilesystemAttachmentStorage;
  let janitor: LocalFilesystemObjectStoreJanitor;

  const openScope = (clinicId: ClinicId) => createTenantScope(clinicId, databases.app);

  async function exists(key: string): Promise<boolean> {
    try {
      await access(join(storageDir, key));
      return true;
    } catch {
      return false;
    }
  }

  async function writeOrphan(key: string, modifiedAt: Date): Promise<string> {
    const fullPath = join(storageDir, key);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, PNG_BYTES);
    await utimes(fullPath, modifiedAt, modifiedAt);
    return key;
  }

  async function orphanDeletionAudits(key: string): Promise<number> {
    const rows = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(eq(auditLogs.action, "ATTACHMENT_ORPHAN_OBJECT_DELETED"));
    return rows.filter(
      (row) =>
        typeof row.metadata === "object" &&
        row.metadata !== null &&
        "storageKey" in row.metadata &&
        row.metadata.storageKey === key,
    ).length;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    doctorOfA = doctorActor(graphA);
  });

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-att-reconcile-"));
    storage = new LocalFilesystemAttachmentStorage(storageDir, "test-reconcile-attachments");
    janitor = new LocalFilesystemObjectStoreJanitor(storageDir, "test-reconcile-attachments");
    return async () => {
      await rm(storageDir, { recursive: true, force: true });
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("reports unreferenced attachments and .partial files without deleting on dry run, and keeps referenced files", async () => {
    const uploaded = await uploadAttachment(
      clinicA.scope,
      doctorOfA,
      { patientId: graphA.patientId, fileName: "kept.png", mimeType: "image/png", data: PNG_BYTES },
      CLIENT_META,
      storage,
    );
    await utimes(join(storageDir, uploaded.storageKey), TWO_HOURS_AGO, TWO_HOURS_AGO);

    const orphanKey = await writeOrphan(
      `clinics/${clinicA.clinicId}/ultrasound_image/${generateUuidV7()}.png`,
      TWO_HOURS_AGO,
    );
    const partialKey = await writeOrphan(
      `clinics/${clinicA.clinicId}/external_exam/${generateUuidV7()}.pdf.${generateUuidV7()}.partial`,
      TWO_HOURS_AGO,
    );

    const report = await reconcileOrphanAttachmentObjects(
      janitor,
      { apply: false, clinicIds: [clinicA.clinicId] },
      openScope,
    );

    expect(report.orphans.map((o) => o.key)).toEqual([orphanKey, partialKey].sort());
    expect(report.deleted).toEqual([]);
    expect(await exists(uploaded.storageKey)).toBe(true);
    expect(await exists(orphanKey)).toBe(true);
    expect(await exists(partialKey)).toBe(true);
    expect(await orphanDeletionAudits(orphanKey)).toBe(0);
  });

  it("with apply deletes only unreferenced attachment orphans and .partial files, audits them, and respects clinic scope and minAgeMs", async () => {
    const uploaded = await uploadAttachment(
      clinicA.scope,
      doctorOfA,
      { patientId: graphA.patientId, fileName: "kept.png", mimeType: "image/png", data: PNG_BYTES },
      CLIENT_META,
      storage,
    );
    await utimes(join(storageDir, uploaded.storageKey), TWO_HOURS_AGO, TWO_HOURS_AGO);

    const oldOrphanA = await writeOrphan(
      `clinics/${clinicA.clinicId}/ultrasound_image/${generateUuidV7()}.png`,
      TWO_HOURS_AGO,
    );
    const partialOrphanA = await writeOrphan(
      `clinics/${clinicA.clinicId}/consent_form/${generateUuidV7()}.pdf.${generateUuidV7()}.partial`,
      TWO_HOURS_AGO,
    );
    const recentOrphanA = await writeOrphan(
      `clinics/${clinicA.clinicId}/other/${generateUuidV7()}.png`,
      new Date(),
    );
    const otherClinicOrphanB = await writeOrphan(
      `clinics/${clinicB.clinicId}/ultrasound_image/${generateUuidV7()}.png`,
      TWO_HOURS_AGO,
    );
    const legacyOrphan = await writeOrphan(
      `ultrasound_image/${generateUuidV7()}.png`,
      TWO_HOURS_AGO,
    );

    const report = await reconcileOrphanAttachmentObjects(
      janitor,
      { apply: true, clinicIds: [clinicA.clinicId] },
      openScope,
    );

    expect(report.deleted).toEqual([oldOrphanA, partialOrphanA].sort());
    expect(report.recentUnreferenced).toBe(1);
    expect(report.outsideClinics).toBe(2); // clinicB + legacy (clinic nº 1)

    expect(await exists(uploaded.storageKey)).toBe(true);
    expect(await exists(oldOrphanA)).toBe(false);
    expect(await exists(partialOrphanA)).toBe(false);
    expect(await exists(recentOrphanA)).toBe(true);
    expect(await exists(otherClinicOrphanB)).toBe(true);
    expect(await exists(legacyOrphan)).toBe(true);

    expect(await orphanDeletionAudits(oldOrphanA)).toBe(1);
    expect(await orphanDeletionAudits(partialOrphanA)).toBe(1);

    // Reconciling clinic nº 1 cleans up the legacy unprefixed attachment key.
    const legacyReport = await reconcileOrphanAttachmentObjects(
      janitor,
      { apply: true, clinicIds: [LEGACY_CLINIC_ID] },
      openScope,
    );
    expect(legacyReport.deleted).toEqual([legacyOrphan]);
    expect(await exists(legacyOrphan)).toBe(false);
  });
});
