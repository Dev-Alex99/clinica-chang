"use client";

import { useEffect, useId, useState } from "react";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { patientAllergyListResponseSchema } from "./api-schemas";
import type { PatientAllergyDto } from "./api-schemas";

interface AnaphylaxisPlanFieldsProps {
  readonly patientId: string;
  readonly rescueMedication: string;
  readonly onRescueMedicationChange: (value: string) => void;
}

type AllergenPreview =
  | { readonly state: "loading" }
  | { readonly state: "failed" }
  | { readonly state: "loaded"; readonly confirmed: readonly PatientAllergyDto[] };

/**
 * The Plano de Ação de Anafilaxia fields (spec 04, D7): the rescue medication the doctor writes,
 * and a preview of the allergens the server will print, the patient's confirmed active allergies
 * (the server reads them again when it issues the plan).
 */
export function AnaphylaxisPlanFields({
  patientId,
  rescueMedication,
  onRescueMedicationChange,
}: AnaphylaxisPlanFieldsProps) {
  const allergensId = useId();
  const [preview, setPreview] = useState<AllergenPreview>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      try {
        const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        const parsed = patientAllergyListResponseSchema.safeParse(
          await response.json().catch(() => null),
        );
        if (cancelled) {
          return;
        }
        if (!response.ok || !parsed.success) {
          setPreview({ state: "failed" });
          return;
        }
        const confirmed = parsed.data.data.filter(
          (allergy) => allergy.status === "ACTIVE" && allergy.verification === "CONFIRMED",
        );
        setPreview({ state: "loaded", confirmed });
      } catch {
        if (!cancelled) {
          setPreview({ state: "failed" });
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  return (
    <div className="space-y-4">
      <section aria-labelledby={allergensId} className="space-y-1">
        <h4 id={allergensId} className="text-sm font-medium text-neutral-800">
          Alérgenos a evitar (alergias confirmadas)
        </h4>
        {preview.state === "loading" && (
          <p className="text-sm text-neutral-600">Carregando alergias…</p>
        )}
        {preview.state === "failed" && (
          <InlineAlert tone="error">Não foi possível carregar as alergias do paciente.</InlineAlert>
        )}
        {preview.state === "loaded" && preview.confirmed.length === 0 && (
          <InlineAlert tone="warning">
            Nenhuma alergia confirmada e ativa. Confirme a alergia na lista de alergias antes de
            emitir o plano.
          </InlineAlert>
        )}
        {preview.state === "loaded" && preview.confirmed.length > 0 && (
          <ul aria-label="Alérgenos do plano" className="list-disc pl-5 text-sm text-neutral-900">
            {preview.confirmed.map((allergy) => (
              <li key={allergy.id}>{allergy.substance}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-neutral-600">
          Alergias suspeitas não entram no plano. Sinais leves e graves, instruções e SAMU 192 são
          impressos automaticamente.
        </p>
      </section>
      <Field
        label="Medicação de resgate"
        name="rescueMedication"
        required
        hint="O autoinjetor continua sendo prescrito em uma receita; o plano apenas o menciona."
      >
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={rescueMedication}
            onChange={(event) => {
              onRescueMedicationChange(event.target.value);
            }}
            placeholder="Medicamento, dose, via e quando repetir (ex.: adrenalina autoinjetável IM na face externa da coxa)."
          />
        )}
      </Field>
    </div>
  );
}
