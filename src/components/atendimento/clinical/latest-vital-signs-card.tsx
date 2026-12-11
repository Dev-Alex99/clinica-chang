"use client";

import { useEffect, useId, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import { latestVitalSignsResponseSchema } from "./api-schemas";
import type { LatestVitalSignsDto } from "./api-schemas";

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

type CardState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "loaded"; readonly data: LatestVitalSignsDto };

interface LatestVitalSignsCardProps {
  readonly patientId: string;
  /** Changes when new measurements may exist (the prontuário was signed), to reload them. */
  readonly refreshKey: string;
}

/** "Últimos sinais vitais": the current value of each code, with its date, and the BMI. */
export function LatestVitalSignsCard({ patientId, refreshKey }: LatestVitalSignsCardProps) {
  const headingId = useId();
  const [state, setState] = useState<CardState>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}/vital-signs`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        const parsed = latestVitalSignsResponseSchema.safeParse(await response.json().catch(() => null));
        if (active) {
          setState(response.ok && parsed.success ? { kind: "loaded", data: parsed.data.data } : { kind: "error" });
        }
      } catch {
        if (active) {
          setState({ kind: "error" });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [patientId, refreshKey]);

  return (
    <section aria-labelledby={headingId} className="rounded-xl border border-[#E6F6F8] bg-[#F7FCFD] p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h5 id={headingId} className="text-[11px] font-bold uppercase tracking-wide text-[#263547]/80">
          Últimos sinais vitais
        </h5>
        {state.kind === "loaded" && state.data.bmi !== null && (
          <span className="text-[11px] font-semibold tabular-nums text-[#263547]">
            {`IMC ${formatVitalNumber(state.data.bmi)} kg/m²`}
          </span>
        )}
      </div>
      {state.kind === "loading" && <p className="text-xs text-[#263547]/60">Carregando…</p>}
      {state.kind === "error" && (
        <p className="text-xs text-[#263547]/70">Não foi possível carregar os últimos sinais vitais.</p>
      )}
      {state.kind === "loaded" && state.data.measurements.length === 0 && (
        <p className="text-xs text-[#263547]/70">Nenhum sinal vital registrado anteriormente.</p>
      )}
      {state.kind === "loaded" && state.data.measurements.length > 0 && (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
          {state.data.measurements.map((measurement) => (
            <li key={measurement.code} className="text-xs text-[#263547]">
              <span className="block text-[10px] text-[#263547]/70">
                {VITAL_SIGN_DEFINITIONS[measurement.code].labelPt}
              </span>
              <span className="font-semibold tabular-nums">{formatVitalNumber(measurement.value)}</span>{" "}
              <span className="text-[10px] tabular-nums text-[#263547]/60">
                {BAHIA_DATE.format(new Date(measurement.measuredAt))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
