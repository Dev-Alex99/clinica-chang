"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { patientAllergyListResponseSchema } from "./api-schemas";
import type { PatientAllergyDto } from "./api-schemas";
import { RequiredMark } from "@/components/ui/field";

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
    <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <div>
        <p className="mb-1 text-xs font-semibold text-neutral-900">
          Alérgenos a evitar (alergias confirmadas)
        </p>
        {preview.state === "loading" && (
          <p className="text-xs text-neutral-900/70">Carregando alergias...</p>
        )}
        {preview.state === "failed" && (
          <p role="alert" className="text-xs text-danger-800">
            Não foi possível carregar as alergias do paciente.
          </p>
        )}
        {preview.state === "loaded" && preview.confirmed.length === 0 && (
          <p role="alert" className="text-xs text-warning-900">
            Nenhuma alergia confirmada e ativa. Confirme a alergia na lista de alergias antes de
            emitir o plano.
          </p>
        )}
        {preview.state === "loaded" && preview.confirmed.length > 0 && (
          <ul aria-label="Alérgenos do plano" className="list-disc pl-5 text-xs text-neutral-900">
            {preview.confirmed.map((allergy) => (
              <li key={allergy.id}>{allergy.substance}</li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs text-neutral-900/70">
          Alergias suspeitas não entram no plano. Sinais leves e graves, instruções e SAMU 192 são
          impressos automaticamente.
        </p>
      </div>
      <div>
        <label
          htmlFor="anaphylaxis-rescue"
          className="mb-1 block text-xs font-semibold text-neutral-900"
        >
          Medicação de resgate
          <RequiredMark />
        </label>
        <textarea
          id="anaphylaxis-rescue"
          rows={3}
          required
          value={rescueMedication}
          onChange={(event) => {
            onRescueMedicationChange(event.target.value);
          }}
          placeholder="Medicamento, dose, via e quando repetir (ex.: adrenalina autoinjetável IM na face externa da coxa)."
          className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
        />
        <p className="mt-1 text-xs text-neutral-900/70">
          O autoinjetor continua sendo prescrito em uma receita; o plano apenas o menciona.
        </p>
      </div>
    </div>
  );
}
