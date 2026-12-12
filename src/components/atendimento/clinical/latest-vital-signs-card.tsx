"use client";

import { useId } from "react";
import { bodyMassIndex, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode } from "@/lib/clinical/vital-sign-codes";
import type { PatientSummaryMedicalDto } from "./use-patient-summary";

const BAHIA_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** A measured value as the doctor reads it: decimal comma, no trailing zeros. */
export function formatVitalNumber(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

/** A date as the doctor reads it, on the clinic's calendar: "20/11/2026". */
export function formatClinicDate(iso: string): string {
  return BAHIA_DATE.format(new Date(iso));
}

interface LatestVitalSignsCardProps {
  /** The current value of each measured code, from the patient summary. */
  readonly measurements: PatientSummaryMedicalDto["lastVitals"];
}

/** "Últimos sinais vitais": the current value of each code, with its date, and the BMI computed from them. */
export function LatestVitalSignsCard({ measurements }: LatestVitalSignsCardProps) {
  const headingId = useId();
  const valueOf = (code: VitalSignCode): number | null =>
    measurements.find((measurement) => measurement.code === code)?.value ?? null;
  const bmi = bodyMassIndex(valueOf("WEIGHT"), valueOf("HEIGHT"));

  return (
    <section aria-labelledby={headingId}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold text-neutral-900">
          Últimos sinais vitais
        </h3>
        {bmi !== null && (
          <span className="text-sm font-semibold tabular-nums text-neutral-900">
            {`IMC ${formatVitalNumber(bmi)} kg/m²`}
          </span>
        )}
      </div>
      {measurements.length === 0 ? (
        <p className="text-sm text-neutral-600">Nenhum sinal vital registrado anteriormente.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
          {measurements.map((measurement) => (
            <li key={measurement.code} className="text-sm text-neutral-900">
              <span className="block text-xs text-neutral-600">
                {VITAL_SIGN_DEFINITIONS[measurement.code].labelPt}
              </span>
              <span className="font-semibold tabular-nums">
                {formatVitalNumber(measurement.value)}
              </span>{" "}
              <span className="text-xs tabular-nums text-neutral-600">
                {formatClinicDate(measurement.measuredAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
