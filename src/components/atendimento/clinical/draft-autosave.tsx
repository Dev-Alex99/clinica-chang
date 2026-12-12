"use client";

import { useImperativeHandle } from "react";
import type { Ref } from "react";
import { UnsavedWorkLeaveGuard } from "@/components/shared/unsaved-work-leave-guard";
import { useDraftAutosave } from "@/lib/client/use-draft-autosave";
import type { PersistOutcome, SaveTrigger } from "@/lib/client/use-draft-autosave";
import { DraftStatus } from "../draft-status";
import { useDraftSnapshot } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { serializeDraft } from "./soap-draft";

/** What the workspace may ask of the autosave: an explicit save, and its dirty baseline. */
export interface DraftAutosaveHandle {
  /** Resolves `true` when the content present at call time is persisted. */
  readonly save: (trigger: SaveTrigger, force?: boolean) => Promise<boolean>;
  readonly isDirtyNow: () => boolean;
  /** Marks `snapshot` (a {@link serializeDraft} result) as the persisted content. */
  readonly resetBaseline: (snapshot: string) => void;
}

interface DraftAutosaveProps {
  readonly store: DraftStore;
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly isSaving: boolean;
  readonly problem: string | null;
  /** Shows the save indicator; the autosave keeps running (and guarding) while hidden. */
  readonly showStatus: boolean;
  readonly persist: (trigger: SaveTrigger) => Promise<PersistOutcome>;
  readonly ref: Ref<DraftAutosaveHandle>;
}

/**
 * Runs the draft autosave against the store's snapshot. It is the only part of the workspace
 * that re-renders on every keystroke, and all it renders is the save indicator.
 */
export function DraftAutosave({
  store,
  enabled,
  paused,
  isSaving,
  problem,
  showStatus,
  persist,
  ref,
}: DraftAutosaveProps) {
  const draft = useDraftSnapshot(store);
  const autosave = useDraftAutosave({
    snapshot: serializeDraft(draft),
    enabled,
    paused,
    canAutosave: true,
    persist,
  });
  const { save, isDirtyNow, resetBaseline } = autosave;
  useImperativeHandle(ref, () => ({ save, isDirtyNow, resetBaseline }), [
    save,
    isDirtyNow,
    resetBaseline,
  ]);

  return (
    <>
      <UnsavedWorkLeaveGuard />
      {showStatus ? (
        <DraftStatus
          isSaving={isSaving}
          isDirty={autosave.isDirty}
          lastSavedAt={autosave.lastSavedAt}
          problem={autosave.hasAutosaveFailed ? problem : null}
        />
      ) : null}
    </>
  );
}
