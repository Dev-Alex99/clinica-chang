"use client";

import { useCallback, useEffect, useState } from "react";
import type { AllergySeverity } from "@/db/schema/enums";
import { CATEGORY_LABELS, SEVERITY_LABELS } from "@/components/atendimento/clinical/allergy-fields";
import { patientAllergyListResponseSchema } from "@/components/atendimento/clinical/api-schemas";
import type {
  PatientAllergyReportDto,
  PatientAllergyDto,
} from "@/components/atendimento/clinical/api-schemas";
import { Button } from "@/components/ui/button";
import { AlertTriangleIcon } from "@/components/ui/icons";
import { apiFetch } from "@/lib/client/api-fetch";
import { ALLERGY_VERIFICATION_LABELS } from "@/lib/clinical/allergy-labels";

/** The same severity chips as the workspace's allergy strip (`allergies-banner.tsx`). */
const SEVERITY_CHIP_CLASSES: Readonly<Record<AllergySeverity, string>> = {
  MILD: "border-danger-300 bg-white text-danger-900",
  MODERATE: "border-danger-400 bg-danger-100 text-danger-950",
  SEVERE: "border-danger-700 bg-danger-600 text-white",
  LIFE_THREATENING: "border-danger-950 bg-danger-900 text-white font-bold",
};

type AllergiesState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | {
      readonly kind: "loaded";
      readonly active: readonly PatientAllergyDto[];
      readonly reported: readonly PatientAllergyReportDto[];
    };

function chipLabel(allergy: PatientAllergyDto): string {
  return [
    `${allergy.substance} · ${SEVERITY_LABELS[allergy.severity]}`,
    allergy.reaction === null ? "" : ` (${allergy.reaction})`,
    allergy.verification === "SUSPECTED" ? ` · ${ALLERGY_VERIFICATION_LABELS.SUSPECTED}` : "",
  ].join("");
}

/**
 * The workspace's allergy strip in reading mode (spec 05, D4): the active allergies and the ones
 * the patient declared, in the same chips, with no action that changes them. A failed load says
 * the allergies are not verified, never "sem alergias".
 */
export function ReadOnlyAllergies({ patientId }: { readonly patientId: string }) {
  const [state, setState] = useState<AllergiesState>({ kind: "loading" });

  const load = useCallback(async (): Promise<void> => {
    setState({ kind: "loading" });
    try {
      const response = await apiFetch(
        `/api/v1/patients/${encodeURIComponent(patientId)}/allergies`,
        { cache: "no-store" },
      );
      const parsed = patientAllergyListResponseSchema.safeParse(
        await response.json().catch(() => null),
      );
      setState(
        response.ok && parsed.success
          ? {
              kind: "loaded",
              active: parsed.data.data.filter((allergy) => allergy.status === "ACTIVE"),
              reported: parsed.data.patientReported,
            }
          : { kind: "error" },
      );
    } catch {
      setState({ kind: "error" });
    }
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  const isAlerting =
    state.kind === "error" ||
    (state.kind === "loaded" && (state.active.length > 0 || state.reported.length > 0));

  return (
    <section
      aria-label="Alergias do paciente"
      className={`flex flex-wrap items-center gap-1.5 border-t px-4 py-1.5 ${
        isAlerting
          ? "border-danger-300 bg-danger-50 text-danger-950"
          : "border-neutral-100 bg-neutral-50 text-neutral-900"
      }`}
    >
      <span
        className={`inline-flex shrink-0 items-center gap-1 text-xs font-bold uppercase tracking-wide ${
          isAlerting ? "text-danger-800" : "text-neutral-600"
        }`}
      >
        <span className={isAlerting ? "text-danger-600" : "text-neutral-500"}>
          <AlertTriangleIcon size="sm" />
        </span>
        Alergias:
      </span>
      {state.kind === "loading" && <span className="text-xs text-neutral-600">Carregando…</span>}
      {state.kind === "error" && (
        <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-xs font-bold">
          Não verificadas: falha ao carregar as alergias
          <Button size="sm" onClick={() => void load()}>
            Tentar novamente
          </Button>
        </span>
      )}
      {state.kind === "loaded" && state.active.length === 0 && state.reported.length === 0 && (
        <span className="text-xs text-neutral-600">Sem alergias ativas</span>
      )}
      {state.kind === "loaded" &&
        state.active.map((allergy) => (
          <span
            key={allergy.id}
            title={`${CATEGORY_LABELS[allergy.category]}${allergy.reaction !== null ? ` • Reação: ${allergy.reaction}` : ""}`}
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${SEVERITY_CHIP_CLASSES[allergy.severity]}`}
          >
            {chipLabel(allergy)}
          </span>
        ))}
      {state.kind === "loaded" &&
        state.reported.map((report) => (
          <span
            key={report.id}
            className="inline-flex items-center rounded-full border border-dashed border-danger-400 bg-white px-2 py-0.5 text-xs font-semibold text-danger-900"
          >
            {`${report.reportedText} · relatada pelo paciente, não verificada`}
          </span>
        ))}
    </section>
  );
}
