"use client";

import { memo, useCallback } from "react";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { SpecialtyForms } from "./specialty-forms";

interface SpecialtySectionProps {
  readonly store: DraftStore;
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly disabled: boolean;
}

/** The specialty's structured form; it re-renders only when the specialty payload changes. */
export const SpecialtySection = memo(function SpecialtySection({
  store,
  patientId,
  encounterId,
  clinicalRecordId,
  disabled,
}: SpecialtySectionProps) {
  const payload = useDraftField(store, "specialtyPayload");
  const weightKg = useDraftField(store, "vitalSigns").weightKg ?? null;
  const handleChange = useCallback(
    (next: SpecialtyPayload): void => {
      store.setField("specialtyPayload", next);
    },
    [store],
  );

  return (
    <SpecialtyForms
      patientId={patientId}
      encounterId={encounterId}
      clinicalRecordId={clinicalRecordId}
      payload={payload}
      weightKg={weightKg}
      disabled={disabled}
      onChange={handleChange}
    />
  );
});
