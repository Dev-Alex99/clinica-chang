import { z } from "zod";
import type { LocalDraftBackend } from "./local-draft-backend";

/**
 * The encrypted local copy of a draft the server could not save (ticket fiabilidad/01, decided
 * 2026-12-16; LGPD reasoning in docs/07-arquitectura-y-api.md).
 *
 * - Each user of each clinic has an AES-GCM key generated in the browser as non-extractable: the
 *   page can use it but never read it, and it never leaves the device.
 * - A copy is readable only with its owner's key, and only in the slot it was written to (the
 *   owner and the record are the AES-GCM additional data).
 * - Copies expire after {@link LOCAL_DRAFT_TTL_MS}; signing out wipes every copy and every key.
 * - A tab's operations run one at a time, in the order they were called.
 */

/** How long a copy is kept: a working day and the next morning. */
export const LOCAL_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/** Whose copy it is: the session's user in the session's active clinic. */
export interface LocalDraftOwner {
  readonly userId: string;
  readonly clinicId: string;
}

export interface LocalDraftCopy {
  /** The draft as its screen serializes it. */
  readonly snapshot: string;
  /** The server version the copy diverged from (`null`: the record did not exist yet). */
  readonly baseUpdatedAt: string | null;
  readonly savedAt: Date;
}

export interface LocalDraftVault {
  save(
    owner: LocalDraftOwner,
    recordKey: string,
    copy: Omit<LocalDraftCopy, "savedAt">,
  ): Promise<void>;
  read(owner: LocalDraftOwner, recordKey: string): Promise<LocalDraftCopy | null>;
  discard(owner: LocalDraftOwner, recordKey: string): Promise<void>;
  wipe(): Promise<void>;
}

const storedCopySchema = z.object({
  owner: z.string(),
  savedAt: z.number(),
  baseUpdatedAt: z.string().nullable(),
  iv: z.instanceof(Uint8Array),
  ciphertext: z.instanceof(Uint8Array),
});

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const ALGORITHM = "AES-GCM";
const encoder = new TextEncoder();

function ownerId(owner: LocalDraftOwner): string {
  return `${owner.userId}|${owner.clinicId}`;
}

function slotId(owner: LocalDraftOwner, recordKey: string): string {
  return `${ownerId(owner)}|${recordKey}`;
}

export function createLocalDraftVault(options: {
  readonly backend: () => LocalDraftBackend;
  readonly now?: () => number;
}): LocalDraftVault {
  const now = options.now ?? Date.now;
  let lastSweepAt = Number.NEGATIVE_INFINITY;

  async function keyOf(owner: LocalDraftOwner, create: boolean): Promise<CryptoKey | null> {
    const backend = options.backend();
    const stored = await backend.readKey(ownerId(owner));
    if (stored instanceof CryptoKey) {
      return stored;
    }
    if (!create) {
      return null;
    }
    const candidate = await crypto.subtle.generateKey({ name: ALGORITHM, length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const kept = await backend.keepKey(ownerId(owner), candidate);
    return kept instanceof CryptoKey ? kept : null;
  }

  /** Drops expired copies, and the keys of other users who have no copy left; at most hourly. */
  async function sweep(current: LocalDraftOwner): Promise<void> {
    if (now() - lastSweepAt < SWEEP_INTERVAL_MS) {
      return;
    }
    lastSweepAt = now();
    const backend = options.backend();
    const live = new Set([ownerId(current)]);
    for (const [id, value] of await backend.entries()) {
      const parsed = storedCopySchema.safeParse(value);
      if (!parsed.success || now() - parsed.data.savedAt > LOCAL_DRAFT_TTL_MS) {
        await backend.delete(id);
      } else {
        live.add(parsed.data.owner);
      }
    }
    for (const owner of await backend.keyOwners()) {
      if (!live.has(owner)) {
        await backend.deleteKey(owner);
      }
    }
  }

  const operations: LocalDraftVault = {
    async save(owner, recordKey, copy) {
      await sweep(owner);
      const key = await keyOf(owner, true);
      if (key === null) {
        return;
      }
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: ALGORITHM, iv, additionalData: encoder.encode(slotId(owner, recordKey)) },
        key,
        encoder.encode(copy.snapshot),
      );
      // Bytes as this realm's Uint8Array: `subtle` may hand back another realm's ArrayBuffer.
      const ciphertext = new Uint8Array(encrypted);
      await options.backend().put(slotId(owner, recordKey), {
        owner: ownerId(owner),
        savedAt: now(),
        baseUpdatedAt: copy.baseUpdatedAt,
        iv,
        ciphertext,
      });
    },

    async read(owner, recordKey) {
      await sweep(owner);
      const backend = options.backend();
      const id = slotId(owner, recordKey);
      const parsed = storedCopySchema.safeParse(await backend.get(id));
      if (!parsed.success) {
        return null;
      }
      const stored = parsed.data;
      const key = await keyOf(owner, false);
      if (key === null || now() - stored.savedAt > LOCAL_DRAFT_TTL_MS) {
        await backend.delete(id);
        return null;
      }
      try {
        const plaintext = await crypto.subtle.decrypt(
          { name: ALGORITHM, iv: stored.iv, additionalData: encoder.encode(id) },
          key,
          stored.ciphertext,
        );
        return {
          snapshot: new TextDecoder().decode(plaintext),
          baseUpdatedAt: stored.baseUpdatedAt,
          savedAt: new Date(stored.savedAt),
        };
      } catch {
        // Not this slot's copy, or written under a key since deleted: unreadable, so dropped.
        await backend.delete(id);
        return null;
      }
    },

    async discard(owner, recordKey) {
      await options.backend().delete(slotId(owner, recordKey));
    },

    async wipe() {
      await options.backend().wipe();
    },
  };

  // A tab's operations run one at a time, in call order: a copy written as a screen closes is
  // there for the read of the screen that opens next.
  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation, operation);
    tail = result.catch(() => undefined);
    return result;
  }

  return {
    save: (owner, recordKey, copy) => serial(() => operations.save(owner, recordKey, copy)),
    read: (owner, recordKey) => serial(() => operations.read(owner, recordKey)),
    discard: (owner, recordKey) => serial(() => operations.discard(owner, recordKey)),
    wipe: () => serial(() => operations.wipe()),
  };
}
