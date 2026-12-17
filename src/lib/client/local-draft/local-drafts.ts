import { createIndexedDbBackend, createMemoryBackend } from "./local-draft-backend";
import type { LocalDraftBackend } from "./local-draft-backend";
import { createLocalDraftVault } from "./local-draft-vault";
import type { LocalDraftOwner } from "./local-draft-vault";

let backend: LocalDraftBackend | null = null;
let owner: LocalDraftOwner | null = null;

function appBackend(): LocalDraftBackend {
  backend ??=
    typeof indexedDB === "undefined" ? createMemoryBackend() : createIndexedDbBackend(indexedDB);
  return backend;
}

/** This browser's encrypted local copies of drafts the server could not save (ticket fiabilidad/01). */
export const localDrafts = createLocalDraftVault({ backend: appBackend });

/** Records whose copies this tab reads and writes; the app shell calls it on every render. */
export function rememberLocalDraftOwner(next: LocalDraftOwner): void {
  owner = next;
}

/** The session's user in its active clinic; `null` outside the app shell, so nothing is copied. */
export function getLocalDraftOwner(): LocalDraftOwner | null {
  return owner;
}

const WIPE_TIMEOUT_MS = 2_000;

/**
 * Deletes every local copy and every key on this browser (sign-out). Never rejects and never holds
 * the sign-out more than {@link WIPE_TIMEOUT_MS}: the user leaves either way.
 */
export async function wipeLocalDrafts(): Promise<void> {
  owner = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    localDrafts.wipe().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, WIPE_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
}
