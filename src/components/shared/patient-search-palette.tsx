"use client";

import dynamic from "next/dynamic";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";

/** Who searches: a clinician opens the chart, reception opens the patient's record at the front desk. */
export type PatientSearchAudience = "CLINICIAN" | "RECEPTION";

const loadDialog = () => import("./patient-search-dialog");

const PatientSearchDialog = dynamic(
  () => loadDialog().then((module) => module.PatientSearchDialog),
  {
    ssr: false,
  },
);

/** Starts fetching the search dialog's code, so it opens at once (pointer over the button). */
export function preloadPatientSearch(): void {
  void loadDialog();
}

export interface PatientSearchPaletteProps {
  readonly audience: PatientSearchAudience;
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
}

/**
 * The global patient search (spec 03, D5): `Ctrl+K`, or `/` outside a text field, and whatever
 * the caller binds to `onOpenChange(true)`. The dialog's code loads on first use (spec 05, D3).
 */
export function PatientSearchPalette({
  audience,
  isOpen,
  onOpenChange,
}: PatientSearchPaletteProps) {
  const open = (): void => {
    preloadPatientSearch();
    onOpenChange(true);
  };
  useShortcuts(
    "GLOBAL",
    { patientSearch: open, patientSearchSlash: open },
    { ownDialog: "patient-search" },
  );

  return isOpen ? (
    <PatientSearchDialog
      audience={audience}
      onClose={() => {
        onOpenChange(false);
      }}
    />
  ) : null;
}
