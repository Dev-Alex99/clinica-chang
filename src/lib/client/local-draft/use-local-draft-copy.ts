"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getLocalDraftOwner, localDrafts } from "./local-drafts";
import type { LocalDraftCopy, LocalDraftOwner } from "./local-draft-vault";

/** How long the copy waits for the typing to pause before it is rewritten. */
const WRITE_DEBOUNCE_MS = 300;

export interface LocalDraftCopyOptions {
  /** The record's slot, e.g. `clinical-encounter:<encounterId>`. Ids only: never patient data. */
  readonly recordKey: string;
  /** The draft on screen, serialized. */
  readonly snapshot: string;
  /** The server's draft is loaded and editable: only then is the copy compared and offered. */
  readonly ready: boolean;
  /** The record is signed: a copy of it can never be saved, so it is deleted. */
  readonly isSigned: boolean;
  /** The `updatedAt` of the server's draft (`null`: none yet). A change is a successful save. */
  readonly serverUpdatedAt: string | null;
  /** The last save failed: from now on the screen's text is mirrored in the local copy. */
  readonly saveFailed: boolean;
}

/** A local copy that differs from the server's draft, waiting for the user's decision. */
export interface LocalDraftOffer extends LocalDraftCopy {
  /** The server's draft was saved after the copy's base version (in another tab or device). */
  readonly isServerNewer: boolean;
}

function isNewer(serverUpdatedAt: string | null, baseUpdatedAt: string | null): boolean {
  return (
    serverUpdatedAt !== null &&
    (baseUpdatedAt === null || Date.parse(serverUpdatedAt) > Date.parse(baseUpdatedAt))
  );
}

/**
 * The encrypted local copy of a draft the server could not save (ticket fiabilidad/01).
 *
 * - Only after a failed save is the text written, encrypted, to this browser; a successful save,
 *   signing the record and signing out delete it.
 * - When the screen opens with a copy that differs from the server's draft, `offer` asks the user;
 *   nothing is restored silently, and while the question is open the copy is neither rewritten nor
 *   deleted. `restore()` returns the copy's snapshot for the screen to load; the copy stays until
 *   that text is saved.
 */
export function useLocalDraftCopy(options: LocalDraftCopyOptions) {
  const { recordKey, snapshot, ready, isSigned, serverUpdatedAt, saveFailed } = options;
  const [owner] = useState<LocalDraftOwner | null>(getLocalDraftOwner);
  const [offer, setOffer] = useState<LocalDraftCopy | null>(null);
  const [checked, setChecked] = useState(false);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const serverUpdatedAtRef = useRef(serverUpdatedAt);
  serverUpdatedAtRef.current = serverUpdatedAt;
  const pendingWriteRef = useRef<(() => void) | null>(null);

  // Compare once, when the server's draft is on screen.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (owner === null || checked || !(ready || isSigned)) {
      return;
    }
    setChecked(true);
    if (isSigned) {
      void localDrafts.discard(owner, recordKey);
      return;
    }
    void localDrafts.read(owner, recordKey).then((copy) => {
      if (copy === null || !isMountedRef.current) {
        return;
      }
      if (copy.snapshot === snapshotRef.current) {
        void localDrafts.discard(owner, recordKey);
      } else {
        setOffer(copy);
      }
    });
  }, [owner, checked, ready, isSigned, recordKey]);

  // Signed later in this screen: the copy can never be saved.
  useEffect(() => {
    if (owner !== null && checked && isSigned) {
      setOffer(null);
      void localDrafts.discard(owner, recordKey);
    }
  }, [owner, checked, isSigned, recordKey]);

  // A successful save (a new server version, and no failure since) makes the copy useless.
  const savedVersionRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (owner === null || !checked) {
      return;
    }
    const previous = savedVersionRef.current;
    savedVersionRef.current = serverUpdatedAt;
    if (previous !== undefined && previous !== serverUpdatedAt && !saveFailed && offer === null) {
      void localDrafts.discard(owner, recordKey);
    }
  }, [owner, checked, serverUpdatedAt, saveFailed, offer, recordKey]);

  // Mirror the text while the server cannot save it.
  useEffect(() => {
    if (owner === null || !checked || offer !== null || !saveFailed || isSigned) {
      return;
    }
    const write = (): void => {
      pendingWriteRef.current = null;
      void localDrafts.save(owner, recordKey, {
        snapshot,
        baseUpdatedAt: serverUpdatedAtRef.current,
      });
    };
    pendingWriteRef.current = write;
    const timer = window.setTimeout(write, WRITE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [owner, checked, offer, saveFailed, isSigned, snapshot, recordKey]);

  // The screen closes (or the tab is hidden) with a write still waiting: write it now.
  useEffect(() => {
    const flush = (): void => pendingWriteRef.current?.();
    const onHidden = (): void => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
      flush();
    };
  }, []);

  const restore = useCallback((): string | null => {
    const snapshotToRestore = offer?.snapshot ?? null;
    setOffer(null);
    return snapshotToRestore;
  }, [offer]);

  const discard = useCallback((): void => {
    setOffer(null);
    if (owner !== null) {
      void localDrafts.discard(owner, recordKey);
    }
  }, [owner, recordKey]);

  const visibleOffer: LocalDraftOffer | null =
    offer === null
      ? null
      : { ...offer, isServerNewer: isNewer(serverUpdatedAt, offer.baseUpdatedAt) };
  return { offer: visibleOffer, restore, discard };
}
