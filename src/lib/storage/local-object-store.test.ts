import { mkdtemp, open, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalFilesystemObjectStore } from "./local-object-store";
import type { LocalObjectStoreFs } from "./local-object-store";
import {
  InvalidObjectKeyError,
  ObjectAlreadyExistsError,
  ObjectNotFoundError,
} from "./object-store";

describe("LocalFilesystemObjectStore (write-once)", () => {
  let baseDir: string;
  let store: LocalFilesystemObjectStore;

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), "clinica-chang-object-store-"));
    store = new LocalFilesystemObjectStore(baseDir, "test-bucket");
  });

  afterAll(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  it("returns exactly the bytes that were written", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 issued");
    await store.putImmutable(
      "documents/0190a1b2-0000-7000-8000-000000000001/issued.pdf",
      bytes,
      "application/pdf",
    );

    const read = await store.get("documents/0190a1b2-0000-7000-8000-000000000001/issued.pdf");

    expect(Buffer.from(read).equals(Buffer.from(bytes))).toBe(true);
  });

  it("refuses to write the same key twice and keeps the original bytes", async () => {
    const key = "documents/0190a1b2-0000-7000-8000-000000000002/issued.pdf";
    const original = new TextEncoder().encode("%PDF-original");
    await store.putImmutable(key, original, "application/pdf");

    await expect(
      store.putImmutable(key, new TextEncoder().encode("%PDF-forged"), "application/pdf"),
    ).rejects.toBeInstanceOf(ObjectAlreadyExistsError);

    expect(Buffer.from(await store.get(key)).toString("utf8")).toBe("%PDF-original");
  });

  it("publishes only the complete object and leaves no temporary file behind, even when the key exists", async () => {
    const directory = "documents/0190a1b2-0000-7000-8000-000000000005";
    await store.putImmutable(
      `${directory}/issued.pdf`,
      new TextEncoder().encode("%PDF-whole"),
      "application/pdf",
    );
    await expect(
      store.putImmutable(
        `${directory}/issued.pdf`,
        new TextEncoder().encode("%PDF-again"),
        "application/pdf",
      ),
    ).rejects.toBeInstanceOf(ObjectAlreadyExistsError);

    expect(await readdir(join(baseDir, directory))).toEqual(["issued.pdf"]);
  });

  it("stores objects as read-only files", async () => {
    const key = "documents/0190a1b2-0000-7000-8000-000000000003/issued.pdf";
    await store.putImmutable(key, new TextEncoder().encode("%PDF-ro"), "application/pdf");

    const info = await stat(join(baseDir, key));

    expect(info.mode & 0o222).toBe(0);
  });

  it("accepts a namespace prefix in the key", async () => {
    const key = "clinic-0190a1b2/documents/0190a1b2-0000-7000-8000-000000000004/issued.pdf";
    await store.putImmutable(key, new TextEncoder().encode("%PDF-ns"), "application/pdf");

    expect(Buffer.from(await store.get(key)).toString("utf8")).toBe("%PDF-ns");
  });

  it("reports a missing object as not found", async () => {
    await expect(
      store.get("documents/0190a1b2-0000-7000-8000-000000000099/issued.pdf"),
    ).rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("rejects keys that could escape the storage directory", async () => {
    for (const key of [
      "../outside.pdf",
      "/etc/passwd",
      "documents/../../x.pdf",
      "Documents/X.pdf",
      "",
    ]) {
      await expect(
        store.putImmutable(key, new TextEncoder().encode("x"), "application/pdf"),
      ).rejects.toBeInstanceOf(InvalidObjectKeyError);
    }
  });

  it("unlinks the temporary .partial file immediately when writeFile fails mid-write with ENOSPC", async () => {
    const enospc = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const failingOpen: LocalObjectStoreFs["open"] = async (path, flags, mode) => {
      const handle = await open(path, flags, mode);
      return {
        writeFile: async (data) => {
          // Simulate a partial write reaching disk before ENOSPC aborts it.
          await handle.writeFile(data.subarray(0, 4));
          throw enospc;
        },
        sync: () => handle.sync(),
        close: () => handle.close(),
      };
    };
    const failingStore = new LocalFilesystemObjectStore(baseDir, "test-bucket", {
      open: failingOpen,
    });
    const directory = "documents/0190a1b2-0000-7000-8000-000000000010";

    await expect(
      failingStore.putImmutable(
        `${directory}/issued.pdf`,
        new TextEncoder().encode("%PDF-1.7 truncated"),
        "application/pdf",
      ),
    ).rejects.toBe(enospc);

    expect(await readdir(join(baseDir, directory))).toEqual([]);
  });

  it("unlinks the temporary .partial file immediately when sync fails with ENOSPC", async () => {
    const enospc = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const failingOpen: LocalObjectStoreFs["open"] = async (path, flags, mode) => {
      const handle = await open(path, flags, mode);
      return {
        writeFile: (data) => handle.writeFile(data),
        sync: async () => {
          throw enospc;
        },
        close: () => handle.close(),
      };
    };
    const failingStore = new LocalFilesystemObjectStore(baseDir, "test-bucket", {
      open: failingOpen,
    });
    const directory = "documents/0190a1b2-0000-7000-8000-000000000011";

    await expect(
      failingStore.putImmutable(
        `${directory}/issued.pdf`,
        new TextEncoder().encode("%PDF-1.7 sync-fail"),
        "application/pdf",
      ),
    ).rejects.toBe(enospc);

    expect(await readdir(join(baseDir, directory))).toEqual([]);
  });
});
