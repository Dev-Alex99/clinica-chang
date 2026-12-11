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
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-neutral-100 bg-neutral-50 p-2.5"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h2
          id={headingId}
          className="text-[11px] font-bold uppercase tracking-wide text-neutral-900/80"
        >
          Últimos sinais vitais
        </h2>
        {bmi !== null && (
          <span className="text-[11px] font-semibold tabular-nums text-neutral-900">
            {`IMC ${formatVitalNumber(bmi)} kg/m²`}
          </span>
        )}
      </div>
      {measurements.length === 0 ? (
        <p className="text-xs text-neutral-900/70">Nenhum sinal vital registrado anteriormente.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
          {measurements.map((measurement) => (
            <li key={measurement.code} className="text-xs text-neutral-900">
              <span className="block text-[10px] text-neutral-900/70">
                {VITAL_SIGN_DEFINITIONS[measurement.code].labelPt}
              </span>
              <span className="font-semibold tabular-nums">
                {formatVitalNumber(measurement.value)}
              </span>{" "}
              <span className="text-[10px] tabular-nums text-neutral-900/80">
                {formatClinicDate(measurement.measuredAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
