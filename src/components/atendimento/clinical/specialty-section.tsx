"use client";

import { memo, useCallback, useMemo, useState } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { formPatientContext } from "@/lib/clinical/forms/form-definition";
import { isMinorBirthDate } from "@/lib/patients/patient-schemas";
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
  const vitalSigns = useDraftField(store, "vitalSigns");
  const weightKg = vitalSigns.weightKg ?? null;
  const lengthHeightCm = vitalSigns.heightCm ?? null;
  const headCircumferenceCm = vitalSigns.headCircumferenceCm ?? null;
  const growthMeasurements = useMemo(
    () => ({ weightKg, lengthHeightCm, headCircumferenceCm }),
    [weightKg, lengthHeightCm, headCircumferenceCm],
  );
  // The consultation's day, fixed when the workspace opens.
  const [openedAt] = useState(() => new Date());
  const [patient] = useState(() => formPatientContext(patientBirthDate, patientSex, openedAt));
  const [patientIsMinor] = useState(() => isMinorBirthDate(patientBirthDate, openedAt));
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
      growthMeasurements={growthMeasurements}
      patient={patient}
      patientIsMinor={patientIsMinor}
      referenceDate={todayInBahia(openedAt)}
      disabled={disabled}
      onChange={handleChange}
    />
  );
});
