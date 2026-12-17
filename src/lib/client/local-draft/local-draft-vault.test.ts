import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryBackend } from "./local-draft-backend";
import type { LocalDraftBackend } from "./local-draft-backend";
import { createLocalDraftVault, LOCAL_DRAFT_TTL_MS } from "./local-draft-vault";
import type { LocalDraftOwner, LocalDraftVault } from "./local-draft-vault";

const DOCTOR: LocalDraftOwner = { userId: "user-doctor", clinicId: "clinic-a" };
const RECEPTION: LocalDraftOwner = { userId: "user-reception", clinicId: "clinic-a" };
const DOCTOR_IN_OTHER_CLINIC: LocalDraftOwner = { userId: "user-doctor", clinicId: "clinic-b" };
const RECORD = "clinical-encounter:enc-1";
const TEXT = JSON.stringify({ subjective: "Dor torácica há dois dias" });
const SERVER_VERSION = "2026-12-16T12:00:00.000Z";

describe("the encrypted local copy of a draft (ticket fiabilidad/01)", () => {
  let backend: LocalDraftBackend;
  let clock: number;
  let vault: LocalDraftVault;

  beforeEach(() => {
    backend = createMemoryBackend();
    clock = Date.parse("2026-12-16T15:00:00.000Z");
    vault = createLocalDraftVault({ backend: () => backend, now: () => clock });
  });

  it("gives the text back to the user who wrote it, with the server version it diverged from", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: SERVER_VERSION });

    await expect(vault.read(DOCTOR, RECORD)).resolves.toEqual({
      snapshot: TEXT,
      baseUpdatedAt: SERVER_VERSION,
      savedAt: new Date(clock),
    });
  });

  it("never shows the copy to another user of the same computer, nor in another clinic", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });

    await expect(vault.read(RECEPTION, RECORD)).resolves.toBeNull();
    await expect(vault.read(DOCTOR_IN_OTHER_CLINIC, RECORD)).resolves.toBeNull();
    await expect(vault.read(DOCTOR, RECORD)).resolves.not.toBeNull();
  });

  it("stores only ciphertext, under a key the page cannot export", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });

    const stored = JSON.stringify(
      (await backend.entries()).map(([id, value]) => [id, value]),
      (_key, value: unknown) =>
        value instanceof ArrayBuffer || ArrayBuffer.isView(value)
          ? Buffer.from(value instanceof ArrayBuffer ? value : value.buffer).toString("latin1")
          : value,
    );
    expect(stored).not.toContain("Dor torácica");
    expect(stored).not.toContain("subjective");
    const key = await backend.readKey("user-doctor|clinic-a");
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key instanceof CryptoKey && key.extractable).toBe(false);
  });

  it("refuses a copy moved to another record's slot", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });
    const [[, stored] = ["", null]] = await backend.entries();
    await backend.put("user-doctor|clinic-a|clinical-encounter:enc-2", stored);

    await expect(vault.read(DOCTOR, "clinical-encounter:enc-2")).resolves.toBeNull();
  });

  it("forgets a copy after 24 hours", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });

    clock += LOCAL_DRAFT_TTL_MS + 1;

    await expect(vault.read(DOCTOR, RECORD)).resolves.toBeNull();
    expect(await backend.entries()).toEqual([]);
  });

  it("sweeps expired copies and the keys of users who have none left", async () => {
    await vault.save(RECEPTION, RECORD, { snapshot: TEXT, baseUpdatedAt: null });
    clock += LOCAL_DRAFT_TTL_MS + 1;

    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });

    expect((await backend.entries()).map(([id]) => id)).toEqual([
      "user-doctor|clinic-a|clinical-encounter:enc-1",
    ]);
    await expect(backend.readKey("user-reception|clinic-a")).resolves.toBeUndefined();
  });

  it("deletes one copy on discard and keeps the others", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });
    await vault.save(DOCTOR, "clinical-encounter:enc-2", { snapshot: TEXT, baseUpdatedAt: null });

    await vault.discard(DOCTOR, RECORD);

    await expect(vault.read(DOCTOR, RECORD)).resolves.toBeNull();
    await expect(vault.read(DOCTOR, "clinical-encounter:enc-2")).resolves.not.toBeNull();
  });

  it("wipes every copy and every key", async () => {
    await vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null });
    await vault.save(RECEPTION, RECORD, { snapshot: TEXT, baseUpdatedAt: null });

    await vault.wipe();

    expect(await backend.entries()).toEqual([]);
    await expect(backend.readKey("user-doctor|clinic-a")).resolves.toBeUndefined();
    await expect(vault.read(DOCTOR, RECORD)).resolves.toBeNull();
  });

  it("keeps one key per user when two tabs save their first copy at the same time", async () => {
    await Promise.all([
      vault.save(DOCTOR, RECORD, { snapshot: TEXT, baseUpdatedAt: null }),
      vault.save(DOCTOR, "clinical-encounter:enc-2", { snapshot: TEXT, baseUpdatedAt: null }),
    ]);

    await expect(vault.read(DOCTOR, RECORD)).resolves.not.toBeNull();
    await expect(vault.read(DOCTOR, "clinical-encounter:enc-2")).resolves.not.toBeNull();
  });
});
