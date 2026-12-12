"use client";

import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";
import { CODE_SEARCH_INPUT_ID } from "./code-autocomplete";
import type { SoapTextField } from "./soap-snippets";
import type { MedicalDocumentType } from "./template-strip";

/** Marks the vital signs block `Alt+V` jumps to. */
export const VITALS_SHORTCUT_TARGET = "vitals";

function focusById(id: string): void {
  document.getElementById(id)?.focus();
}

function focusSoap(field: SoapTextField): void {
  document.querySelector<HTMLElement>(`[data-soap-field="${field}"]`)?.focus();
}

/**
 * The clinical workspace shortcuts of the map (spec 03, D11): S/O/A/P, vital signs, CID, the
 * documents and "Assinar, finalizar e chamar próximo". `Ctrl+S` is bound by the draft autosave.
 */
export function useWorkspaceShortcuts(
  onOpenDocument: (type: MedicalDocumentType) => void,
  onCloseAndCallNext: () => void,
): void {
  useShortcuts("WORKSPACE", {
    focusSubjective: () => focusSoap("subjective"),
    focusObjective: () => focusSoap("objective"),
    focusAssessment: () => focusSoap("assessment"),
    focusPlan: () => focusSoap("plan"),
    focusCodes: () => focusById(CODE_SEARCH_INPUT_ID),
    focusVitals: () => {
      document
        .querySelector<HTMLElement>(
          `[data-shortcut-target="${VITALS_SHORTCUT_TARGET}"] input:not([disabled])`,
        )
        ?.focus();
    },
    newPrescription: () => onOpenDocument("PRESCRIPTION"),
    examRequest: () => onOpenDocument("EXAM_REQUEST"),
    closeAndCallNext: onCloseAndCallNext,
  });
}
