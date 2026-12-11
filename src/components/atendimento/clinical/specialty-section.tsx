"use client";

import { memo, useCallback, useState } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { formPatientContext } from "@/lib/clinical/forms/form-definition";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { SpecialtyForms } from "./specialty-forms";

interface SpecialtySectionProps {
  readonly store: DraftStore;
  readonly patientId: string;
  /** With the sex, what the form's visibility rules read (spec 04, D5). */
  readonly patientBirthDate: string;
  readonly patientSex: BiologicalSex;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly disabled: boolean;
}

function todayInBahia(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(at);
}

/** The specialty's structured form; it re-renders only when the specialty payload changes. */
export const SpecialtySection = memo(function SpecialtySection({
  store,
  patientId,
  patientBirthDate,
  patientSex,
  encounterId,
  clinicalRecordId,
  disabled,
}: SpecialtySectionProps) {
  const payload = useDraftField(store, "specialtyPayload");
  const weightKg = useDraftField(store, "vitalSigns").weightKg ?? null;
  // The consultation's day, fixed when the workspace opens.
  const [openedAt] = useState(() => new Date());
  const [patient] = useState(() => formPatientContext(patientBirthDate, patientSex, openedAt));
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
      patient={patient}
      referenceDate={todayInBahia(openedAt)}
      disabled={disabled}
      onChange={handleChange}
    />
  );
});
