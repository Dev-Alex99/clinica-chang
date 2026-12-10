import { access, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { LocalFilesystemObjectStoreJanitor } from "@/lib/storage/local-object-store-janitor";
import { runDocumentsMaintenance } from "./documents-maintenance";
import type { DocumentsMaintenanceDependencies } from "./documents-maintenance";

const THREE_HOURS_AGO = new Date(Date.now() - 3 * 60 * 60 * 1000);

describe("documents maintenance command", () => {
  let pool: Pool;
  let db: AppDatabase;
  let storageDir: string;
  let store: LocalFilesystemObjectStore;
  let stdout: string[];
  let stderr: string[];

  function dependencies(): DocumentsMaintenanceDependencies {
    return {
      db,
      documentStore: store,
      janitor: new LocalFilesystemObjectStoreJanitor(storageDir, "cli-test-documents"),
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
    };
  }

  async function leaveOldOrphan(): Promise<string> {
    const key = `documents/${generateUuidV7()}/issued.pdf`;
    await store.putImmutable(key, new TextEncoder().encode("%PDF-1.7 orphan"), "application/pdf");
    await utimes(join(storageDir, key), THREE_HOURS_AGO, THREE_HOURS_AGO);
    return key;
  }

  async function exists(key: string): Promise<boolean> {
    try {
      await access(join(storageDir, key));
      return true;
    } catch {
      return false;
    }
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });
  });

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-documents-cli-"));
    store = new LocalFilesystemObjectStore(storageDir, "cli-test-documents");
    stdout = [];
    stderr = [];
    return async () => {
      await rm(storageDir, { recursive: true, force: true });
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  it("reconcile-orphans lists the orphans and deletes nothing without --apply", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(["reconcile-orphans"], dependencies());

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain(orphanKey);
    expect(stdout.join("")).toContain("Dry run: nothing deleted. Re-run with --apply to delete.");
    expect(await exists(orphanKey)).toBe(true);
  });

  it("reconcile-orphans --apply deletes the orphans it lists", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(["reconcile-orphans", "--apply"], dependencies());

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("1 orphan(s), 1 deleted");
    expect(await exists(orphanKey)).toBe(false);
  });

  it("reconcile-orphans --min-age-minutes keeps objects younger than the given age", async () => {
    const orphanKey = await leaveOldOrphan();

    const exitCode = await runDocumentsMaintenance(
      ["reconcile-orphans", "--apply", "--min-age-minutes", "240"],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("0 orphan(s), 0 deleted");
    expect(await exists(orphanKey)).toBe(true);
  });

  it("backfill-pdfs reports the documents it archived, limited by --document-id", async () => {
    const exitCode = await runDocumentsMaintenance(
      ["backfill-pdfs", "--document-id", generateUuidV7()],
      dependencies(),
    );

    expect(exitCode).toBe(0);
    expect(stdout.join("")).toContain("Document PDF backfill: 0 archived, 0 failed");
  });

  it("rejects an unknown command or option with usage and exit code 2", async () => {
    expect(await runDocumentsMaintenance(["delete-everything"], dependencies())).toBe(2);
    expect(await runDocumentsMaintenance(["reconcile-orphans", "--force"], dependencies())).toBe(2);
    expect(
      await runDocumentsMaintenance(["backfill-pdfs", "--document-id", "not-a-uuid"], dependencies()),
    ).toBe(2);
    expect(stderr.join("")).toContain("Usage:");
  });
});
