"use client";

import { useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { TriageFormDialog } from "@/components/shared/triage/triage-form-dialog";
import type { EncounterQueueItemDto } from "./types";

interface TriageTarget {
  readonly encounterId: string;
  readonly patientDisplayName: string;
}

export interface ReceptionTriage {
  /** Whether a queue row offers "Triagem": waiting or called, not Psychology, and allowed by the clinic. */
  readonly offers: (encounter: EncounterQueueItemDto) => boolean;
  readonly open: (encounter: EncounterQueueItemDto) => void;
  /** `Alt+T` on the focused row (or any of its controls) opens the triage. */
  readonly rowKeyDown: (
    encounter: EncounterQueueItemDto,
  ) => (event: KeyboardEvent<HTMLElement>) => void;
  /** The open triage form, or `null`. */
  readonly dialog: ReactNode;
}

/**
 * Reception pre-triage from the queue (spec 03, D3). `canRecord` comes from the server: a
 * secretary only while the clinic keeps `reception_pre_triage_enabled` on.
 */
export function useReceptionTriage(
  canRecord: boolean,
  onSaved: (patientDisplayName: string) => void,
): ReceptionTriage {
  const [target, setTarget] = useState<TriageTarget | null>(null);

  const offers = (encounter: EncounterQueueItemDto): boolean =>
    canRecord &&
    encounter.triage !== null &&
    (encounter.status === "WAITING" || encounter.status === "CALLED");

  const open = (encounter: EncounterQueueItemDto): void => {
    if (offers(encounter)) {
      setTarget({ encounterId: encounter.id, patientDisplayName: encounter.patientDisplayName });
    }
  };

  const rowKeyDown =
    (encounter: EncounterQueueItemDto) =>
    (event: KeyboardEvent<HTMLElement>): void => {
      // `code`, not `key`: Alt+T types "†" on some layouts.
      if (event.altKey && event.code === "KeyT" && offers(encounter)) {
        event.preventDefault();
        open(encounter);
      }
    };

  const dialog =
    target === null ? null : (
      <TriageFormDialog
        encounterId={target.encounterId}
        patientDisplayName={target.patientDisplayName}
        onClose={() => setTarget(null)}
        onSaved={() => {
          setTarget(null);
          onSaved(target.patientDisplayName);
        }}
      />
    );

  return { offers, open, rowKeyDown, dialog };
}

/** The row's "Triagem" action, marked done once a triage exists. */
export function TriageRowButton({
  encounter,
  disabled,
  onOpen,
}: {
  readonly encounter: EncounterQueueItemDto;
  readonly disabled: boolean;
  readonly onOpen: () => void;
}) {
  const recorded = encounter.triage?.recorded === true;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      aria-keyshortcuts="Alt+T"
      title="Triagem (Alt+T)"
      className="inline-flex h-8 items-center justify-center rounded-lg border border-primary-600 bg-white px-2.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 disabled:opacity-60"
    >
      {recorded ? "Triagem ✓" : "Triagem"}
    </button>
  );
}
