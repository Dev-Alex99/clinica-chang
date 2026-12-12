"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ConfirmDialog } from "./confirm-dialog";

export interface ConfirmRequest {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly tone?: "danger" | "primary";
}

interface PendingRequest {
  readonly request: ConfirmRequest;
  readonly resolve: (confirmed: boolean) => void;
}

export interface ConfirmHandle {
  /** Opens the confirmation and resolves `true` on the confirm button, `false` otherwise. */
  readonly confirm: (request: ConfirmRequest) => Promise<boolean>;
  /** Render it where the component renders; it is `null` while nothing is being asked. */
  readonly confirmDialog: ReactNode;
}

/**
 * The one way to ask "are you sure?" from an event handler (the browser's `confirm()` is
 * forbidden by lint). A new question answers the pending one with `false`, and so does
 * unmounting.
 */
export function useConfirm(): ConfirmHandle {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const pendingRef = useRef<PendingRequest | null>(null);

  const settle = useCallback((confirmed: boolean): void => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(confirmed);
  }, []);

  const confirm = useCallback(
    (request: ConfirmRequest): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        pendingRef.current?.resolve(false);
        const next = { request, resolve };
        pendingRef.current = next;
        setPending(next);
      }),
    [],
  );

  useEffect(
    () => () => {
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    },
    [],
  );

  const confirmDialog =
    pending === null ? null : (
      <ConfirmDialog
        title={pending.request.title}
        message={pending.request.message}
        confirmLabel={pending.request.confirmLabel}
        cancelLabel={pending.request.cancelLabel}
        tone={pending.request.tone}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    );

  return { confirm, confirmDialog };
}
