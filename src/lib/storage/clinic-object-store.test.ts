import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_CLINIC_ID, parseClinicId } from "@/db/clinic-id";
import { scopeObjectStore, ObjectKeyOutOfScopeError } from "./clinic-object-store";
import { LocalFilesystemObjectStore } from "./local-object-store";

const CLINIC_A = parseClinicId("0190a1b2-0000-7000-8000-00000000000a");
const CLINIC_B = parseClinicId("0190a1b2-0000-7000-8000-00000000000b");
const PDF = new TextEncoder().encode("%PDF-1.7 clinic scoped");

describe("Clinic-scoped object store", () => {
  let baseDir: string;
  let store: LocalFilesystemObjectStore;

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), "clinica-chang-clinic-store-"));
    store = new LocalFilesystemObjectStore(baseDir, "test-bucket");
  });

  afterAll(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  it("builds every new key under the clinic's own prefix", () => {
    const scoped = scopeObjectStore(store, CLINIC_A);

    expect(scoped.keyFor("documents/0190a1b2-0000-7000-8000-000000000001/issued.pdf")).toBe(
      `clinics/${CLINIC_A}/documents/0190a1b2-0000-7000-8000-000000000001/issued.pdf`,
    );
  });

  it("serves a clinic its own objects and refuses another clinic's key, even when it is known", async () => {
    const storeOfA = scopeObjectStore(store, CLINIC_A);
    const key = storeOfA.keyFor("documents/0190a1b2-0000-7000-8000-000000000002/issued.pdf");
    await storeOfA.putImmutable(key, PDF, "application/pdf");

    expect(Buffer.from(await storeOfA.get(key)).equals(Buffer.from(PDF))).toBe(true);
    await expect(scopeObjectStore(store, CLINIC_B).get(key)).rejects.toBeInstanceOf(
      ObjectKeyOutOfScopeError,
    );
  });

  it("refuses to write outside the clinic's prefix", async () => {
    const storeOfB = scopeObjectStore(store, CLINIC_B);

    await expect(
      storeOfB.putImmutable(
        `clinics/${CLINIC_A}/documents/0190a1b2-0000-7000-8000-000000000003/issued.pdf`,
        PDF,
        "application/pdf",
      ),
    ).rejects.toBeInstanceOf(ObjectKeyOutOfScopeError);
    await expect(
      storeOfB.putImmutable(
        "documents/0190a1b2-0000-7000-8000-000000000003/issued.pdf",
        PDF,
        "application/pdf",
      ),
    ).rejects.toBeInstanceOf(ObjectKeyOutOfScopeError);
  });

  it("keeps serving the unprefixed keys stored before multi-tenancy to clinic nº 1 only", async () => {
    const legacyKey = "documents/0190a1b2-0000-7000-8000-000000000004/issued.pdf";
    await store.putImmutable(legacyKey, PDF, "application/pdf");

    const read = await scopeObjectStore(store, LEGACY_CLINIC_ID).get(legacyKey);

    expect(Buffer.from(read).equals(Buffer.from(PDF))).toBe(true);
    await expect(scopeObjectStore(store, CLINIC_A).get(legacyKey)).rejects.toBeInstanceOf(
      ObjectKeyOutOfScopeError,
    );
  });
});
