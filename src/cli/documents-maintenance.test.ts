import { access, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { createTenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { LocalFilesystemObjectStoreJanitor } from "@/lib/storage/local-object-store-janitor";
import { runDocumentsMaintenance } from "./documents-maintenance";
import type { DocumentsMaintenanceDependencies } from "./documents-maintenance";

const THREE_HOURS_AGO = new Date(Date.now() - 3 * 60 * 60 * 1000);

describe("documents maintenance command", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let storageDir: string;
  let attachmentStorageDir: string;
  let store: LocalFilesystemObjectStore;
  let attachmentStore: LocalFilesystemObjectStore;
  let stdout: string[];
  let stderr: string[];

  function dependencies(): DocumentsMaintenanceDependencies {
    return {
      openScope: (clinicId) => createTenantScope(clinicId, databases.app),
      // What the owner's credentials list in production: here, the clinics this suite works in.
      listClinics: async () => [LEGACY_CLINIC_ID, clinic.clinicId],
      documentStore: store,
      janitor: new LocalFilesystemObjectStoreJanitor(storageDir, "cli-test-documents"),
      attachmentJanitor: new LocalFilesystemObjectStoreJanitor(
        attachmentStorageDir,
        "cli-test-attachments",
      ),
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
    };
  }

  /** An unreferenced object; without `inClinic` it has the unprefixed key of clinic nº 1's era. */
  async function leaveOldOrphan(inClinic?: TestClinic): Promise<string> {
    const path = `documents/${generateUuidV7()}/issued.pdf`;
    const key = inClinic === undefined ? path : `clinics/${inClinic.clinicId}/${path}`;
    await store.putImmutable(key, new TextEncoder().encode("%PDF-1.7 orphan"), "application/pdf");
    await utimes(join(storageDir, key), THREE_HOURS_AGO, THREE_HOURS_AGO);
    return key;
  }

  async function leaveOldAttachmentOrphan(inClinic?: TestClinic): Promise<string> {
    const path = `ultrasound_image/${generateUuidV7()}.png`;
    const key = inClinic === undefined ? path : `clinics/${inClinic.clinicId}/${path}`;
    await attachmentStore.putImmutable(key, new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png");
    await utimes(join(attachmentStorageDir, key), THREE_HOURS_AGO, THREE_HOURS_AGO);
    return key;
  }

  async function exists(key: string, root: string = storageDir): Promise<boolean> {
    try {
      await access(join(root, key));
      return true;
    } catch {
      return false;
    }
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
  });

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-documents-cli-"));
    attachmentStorageDir = await mkdtemp(join(tmpdir(), "clinica-chang-attachments-cli-"));
    store = new LocalFilesystemObjectStore(storageDir, "cli-test-documents");
    attachmentStore = new LocalFilesystemObjectStore(attachmentStorageDir, "cli-test-attachments");
    stdout = [];
    stderr = [];
    return async () => {
      await rm(storageDir, { recursive: true, force: true });
      await rm(attachmentStorageDir, { recursive: true, force: true });
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("reconcile-orphans lists the orphans and deletes nothing without --apply", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--all-clinics"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain(orphanKey);
    expect(stdout.join("")).toContain("Dry run: nothing deleted. Re-run with --apply to delete.");
    expect(await exists(orphanKey)).toBe(true);
  });

  it("reconcile-orphans --apply deletes the orphans it lists", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--all-clinics", "--apply"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("1 orphan(s), 1 deleted");
    expect(await exists(orphanKey)).toBe(false);
  });

  it("reconcile-orphans judges a clinic's objects inside that clinic and deletes its orphans", async () => {
    const orphanKey = await leaveOldOrphan(clinic);

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--all-clinics", "--apply"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain(orphanKey);
    expect(await exists(orphanKey)).toBe(false);
  });

  it("reconcile-orphans --min-age-minutes keeps objects younger than the given age", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--all-clinics", "--apply", "--min-age-minutes", "240"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("0 orphan(s), 0 deleted");
    expect(await exists(orphanKey)).toBe(true);
  });

  it("reconcile-orphans --clinic judges and deletes only that clinic's objects", async () => {
    const ownOrphan = await leaveOldOrphan(clinic);
    const legacyOrphan = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--clinic", clinic.clinicId, "--apply"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("1 orphan(s), 1 deleted");
    expect(await exists(ownOrphan)).toBe(false);
    expect(await exists(legacyOrphan)).toBe(true);
  });

  it("reconcile-orphans --all-clinics never deletes objects of a clinic the owner does not list", async () => {
    const unknownClinicKey = `clinics/${generateUuidV7()}/documents/${generateUuidV7()}/issued.pdf`;
    await store.putImmutable(
      unknownClinicKey,
      new TextEncoder().encode("%PDF-1.7 unknown"),
      "application/pdf",
    );
    await utimes(join(storageDir, unknownClinicKey), THREE_HOURS_AGO, THREE_HOURS_AGO);

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--all-clinics", "--apply"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("1 object(s) of unlisted clinics left untouched");
    expect(await exists(unknownClinicKey)).toBe(true);
  });

  it("backfill-pdfs reports the documents it archived, limited by --clinic and --document-id", async () => {
    const exitCode = await runDocumentsMaintenance(
      ["backfill-pdfs", "--clinic", clinic.clinicId, "--document-id", generateUuidV7()],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain(
      `Document PDF backfill (clinic ${clinic.clinicId}): 0 archived, 0 failed`,
    );
  });

  it("backfill-pdfs --all-clinics runs once for every clinic the owner lists", async () => {
    const exitCode = await runDocumentsMaintenance(
      ["backfill-pdfs", "--all-clinics", "--document-id", generateUuidV7()],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain(
      `Document PDF backfill (clinic ${LEGACY_CLINIC_ID}): 0 archived, 0 failed`,
    );
    expect(stdout.join("")).toContain(
      `Document PDF backfill (clinic ${clinic.clinicId}): 0 archived, 0 failed`,
    );
  });

  it("rejects an unknown command or option with usage and exit code 2", async () => {
    expect(await runDocumentsMaintenance(["delete-everything"], dependencies())).toBe(2);
    expect(
      await runDocumentsMaintenance(
        ["reconcile-orphans", "--all-clinics", "--force"],
        dependencies(),
      ),
    ).toBe(2);
    expect(
      await runDocumentsMaintenance(
        ["backfill-pdfs", "--all-clinics", "--document-id", "not-a-uuid"],
        dependencies(),
      ),
    ).toBe(2);
    expect(
      await runDocumentsMaintenance(["backfill-pdfs", "--clinic", "not-a-uuid"], dependencies()),
    ).toBe(2);
    // A clinic must be chosen, one or all, never both.
    expect(await runDocumentsMaintenance(["backfill-pdfs"], dependencies())).toBe(2);
    expect(await runDocumentsMaintenance(["reconcile-orphans"], dependencies())).toBe(2);
    expect(
      await runDocumentsMaintenance(
        ["reconcile-orphans", "--clinic", clinic.clinicId, "--all-clinics"],
        dependencies(),
      ),
    ).toBe(2);
    expect(
      await runDocumentsMaintenance(
        ["reconcile-orphans", "--all-clinics", "--document-id", generateUuidV7()],
        dependencies(),
      ),
    ).toBe(2);

    expect(stderr.join("")).toContain("Usage:");
  });

  it("reconcile-orphans also scans and deletes attachment orphans alongside document orphans", async () => {
    const docOrphan = await leaveOldOrphan(clinic);
    const attOrphan = await leaveOldAttachmentOrphan(clinic);

    const dryExit = await runDocumentsMaintenance(
      ["reconcile-orphans", "--clinic", clinic.clinicId],
      dependencies(),
    );
    expect(dryExit).toBe(0);
    expect(stdout.join("")).toContain(docOrphan);
    expect(stdout.join("")).toContain(attOrphan);
    expect(stdout.join("")).toContain("Attachment object reconciliation");
    expect(await exists(attOrphan, attachmentStorageDir)).toBe(true);

    stdout = [];
    const applyExit = await runDocumentsMaintenance(
      ["reconcile-orphans", "--clinic", clinic.clinicId, "--apply"],
      dependencies(),
    );
    expect(applyExit).toBe(0);
    expect(stdout.join("")).toContain(
      "Attachment object reconciliation (cli-test-attachments, 1 clinic(s)): 1 scanned, 1 orphan(s), 1 deleted",
    );
    expect(await exists(docOrphan)).toBe(false);
    expect(await exists(attOrphan, attachmentStorageDir)).toBe(false);
  });

  it("prints the usage on stdout and succeeds when asked for --help", async () => {
    expect(await runDocumentsMaintenance(["--help"], dependencies())).toBe(0);

    expect(stdout.join("")).toContain("Usage:");
    expect(stdout.join("")).toContain("documents-maintenance reconcile-orphans");
    expect(stderr).toEqual([]);
  });
});
