"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { searchMedications } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { isMedicationInUse } from "@/lib/clinical/medication-in-use";
import { extractApiErrorMessage, formatBirthDatePtBr } from "./types";
import type { PatientSummaryMedicalDto, SummaryListStatus } from "./use-patient-summary";
import { apiFetch } from "@/lib/client/api-fetch";

type CurrentMedication = PatientSummaryMedicalDto["currentMedications"][number];

const medicationHistorySchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      medicationName: z.string(),
      dosage: z.string().nullable(),
      frequency: z.string().nullable(),
      isActive: z.boolean(),
      stoppedAt: z.string().nullable(),
    }),
  ),
});

type MedicationHistoryItem = z.infer<typeof medicationHistorySchema>["data"][number];

interface MedicationsStripProps {
  readonly patientId: string;
  /** The medications in use of the patient summary. */
  readonly medications: readonly CurrentMedication[];
  readonly status: SummaryListStatus;
  /** Reloads the patient summary after a change, or after a failed load. */
  readonly onChanged: () => Promise<void>;
}

function formatMedicationPillSummary(medication: {
  readonly name: string;
  readonly dosage: string | null;
  readonly frequency: string | null;
}): string {
  const parts: string[] = [medication.name];
  if (medication.dosage !== null && medication.dosage.trim().length > 0) {
    parts.push(medication.dosage.trim());
  }
  if (medication.frequency !== null && medication.frequency.trim().length > 0) {
    parts.push(medication.frequency.trim());
  }
  return parts.join(" · ");
}

/** The patient's medications in use in the workspace header, with add, suspend and reactivate. */
export function MedicationsStrip({
  patientId,
  medications,
  status,
  onChanged,
}: MedicationsStripProps) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [inactiveMedications, setInactiveMedications] = useState<
    readonly MedicationHistoryItem[] | null
  >(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<CurrentMedication | null>(null);

  const [medicationName, setMedicationName] = useState("");
  const [dosage, setDosage] = useState("");
  const [frequency, setFrequency] = useState("");
  const [route, setRoute] = useState("");
  const [notes, setNotes] = useState("");

  const medicationSuggestions = useMemo(
    () => searchMedications(medicationName, 12),
    [medicationName],
  );

  /** The suspended medications (by hand or past their end date), loaded only when the doctor asks for them. */
  async function loadInactiveMedications(): Promise<void> {
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      const parsed = medicationHistorySchema.safeParse(json);
      if (!response.ok || !parsed.success) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar as medicações suspensas."),
        );
        return;
      }
      setInactiveMedications(parsed.data.data.filter((item) => !isMedicationInUse(item)));
    } catch {
      setErrorMessage("Erro de comunicação ao carregar medicações suspensas.");
    }
  }

  async function handleCreateMedication(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedName = medicationName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage("Informe o nome do medicamento em uso.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          medicationName: trimmedName,
          dosage: dosage.trim().length > 0 ? dosage.trim() : null,
          frequency: frequency.trim().length > 0 ? frequency.trim() : null,
          route: route.trim().length > 0 ? route.trim() : null,
          isContinuous: true,
          notes: notes.trim().length > 0 ? notes.trim() : null,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível registrar a medicação em uso."),
        );
        return;
      }
      setMedicationName("");
      setDosage("");
      setFrequency("");
      setRoute("");
      setNotes("");
      setShowForm(false);
      notifyPatientSafetyChanged();
      await onChanged();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar medicação em uso.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleActive(medicationId: string, targetActive: boolean): Promise<void> {
    setTogglingId(medicationId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        // Reactivating also clears the end date, so a finished treatment is in use again.
        body: JSON.stringify({
          id: medicationId,
          isActive: targetActive,
          ...(targetActive ? { stoppedAt: null } : {}),
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível atualizar a medicação."));
        return;
      }
      notifyPatientSafetyChanged();
      if (inactiveMedications !== null) {
        await loadInactiveMedications();
      }
      await onChanged();
    } catch {
      setErrorMessage("Erro de comunicação ao atualizar medicação.");
    } finally {
      setTogglingId(null);
    }
  }

  const showInactive = inactiveMedications !== null;

  return (
    <section
      aria-label="Medicações em Uso Contínuo"
      className="border-t border-[#E6F6F8] bg-[#F8FCFD] px-4 py-1.5 text-[#263547]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
            <svg
              className="h-3.5 w-3.5 shrink-0 text-[#1E7A84]"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12.95 4.05a3.5 3.5 0 0 1 4.95 4.95l-8.9 8.9a3.5 3.5 0 0 1-4.95-4.95l8.9-8.9Z" />
              <path d="M8.5 8.5l3 3" />
            </svg>
            Em Uso:
          </span>

          {status === "error" && (
            <span className="inline-flex flex-wrap items-center gap-2 text-xs font-bold text-red-800">
              NÃO VERIFICADAS: falha ao carregar medicações
              <button
                type="button"
                onClick={() => {
                  void onChanged();
                }}
                className="min-h-7 rounded-md border border-current bg-white px-2.5 text-[11px] font-semibold"
              >
                Tentar novamente
              </button>
            </span>
          )}
          {status === "loading" ? (
            <span className="text-xs text-slate-500">Carregando...</span>
          ) : status === "error" ? null : medications.length === 0 ? (
            <span className="text-xs text-slate-500">Nenhuma medicação contínua registrada</span>
          ) : (
            medications.map((medication) => (
              <span
                key={medication.id}
                title={
                  medication.stopsOn !== null
                    ? `Até ${formatBirthDatePtBr(medication.stopsOn)}`
                    : undefined
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold text-[#263547]"
              >
                <span>{formatMedicationPillSummary(medication)}</span>
                <button
                  type="button"
                  disabled={togglingId === medication.id}
                  aria-label={`Suspender ${medication.name}`}
                  onClick={() => {
                    setPendingRemoval(medication);
                  }}
                  className="min-h-7 rounded-full px-2 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/50 hover:text-[#263547] disabled:opacity-50"
                >
                  {togglingId === medication.id ? "…" : "Suspender"}
                </button>
              </span>
            ))
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-expanded={showInactive}
            onClick={() => {
              if (showInactive) {
                setInactiveMedications(null);
              } else {
                void loadInactiveMedications();
              }
            }}
            className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-50"
          >
            {showInactive ? "Ocultar suspensas" : "Suspensas"}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowForm((prev) => !prev);
            }}
            className="rounded-md border border-[#9ED8DF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
          >
            {showForm ? "Fechar" : "+ Medicação"}
          </button>
        </div>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mt-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {inactiveMedications !== null && inactiveMedications.length === 0 && (
        <p className="mt-1.5 text-[11px] text-slate-500">Nenhuma medicação suspensa.</p>
      )}
      {inactiveMedications !== null && inactiveMedications.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-[#E6F6F8] pt-1.5">
          <span className="text-[11px] font-semibold text-slate-500">Suspensas:</span>
          {inactiveMedications.map((medication) => (
            <span
              key={medication.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500"
            >
              <span className="line-through">
                {formatMedicationPillSummary({ ...medication, name: medication.medicationName })}
              </span>
              {medication.stoppedAt !== null && (
                <span className="text-[10px] tabular-nums text-slate-500">
                  (até {formatBirthDatePtBr(medication.stoppedAt)})
                </span>
              )}
              <button
                type="button"
                disabled={togglingId === medication.id}
                aria-label={`Reativar ${medication.medicationName}`}
                onClick={() => {
                  void handleToggleActive(medication.id, true);
                }}
                className="font-semibold text-[#1E7A84] hover:underline disabled:opacity-50"
              >
                {togglingId === medication.id ? "…" : "Reativar"}
              </button>
            </span>
          ))}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(event) => {
            void handleCreateMedication(event);
          }}
          className="mt-2 grid gap-2 rounded-xl border border-[#C3E7EC] bg-white p-2.5 sm:grid-cols-2 lg:grid-cols-12"
        >
          <div className="lg:col-span-4">
            <label
              htmlFor="medication-name"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Medicamento *
            </label>
            <AutocompleteInput<BrMedicationCatalogItem>
              id="medication-name"
              required
              value={medicationName}
              onChange={setMedicationName}
              items={medicationSuggestions}
              onSelect={(item) => {
                setMedicationName(item.name);
                setDosage(item.defaultDosage);
                setFrequency(item.defaultFrequency);
                setRoute(item.defaultRoute);
              }}
              getSearchText={(item) => item.category}
              placeholder="Ex.: Losartana 50 mg, Metformina, Levotiroxina"
              ariaLabel="Nome do medicamento em uso"
              emptyMessage="Medicamento fora do catálogo — você pode manter o texto digitado."
              className="!rounded-lg !border-[#C3E7EC] !px-2.5 !py-1 !pr-8 !text-xs !text-[#263547]"
              renderOption={(item) => (
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#263547]">
                      {item.name}
                    </span>
                    <span className="shrink-0 rounded bg-[#E6F6F8] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                      {item.category}
                    </span>
                  </div>
                  <span className="truncate text-[11px] text-[#263547]/65">
                    {item.defaultDosage} · {item.defaultFrequency} · {item.defaultRoute}
                  </span>
                </div>
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="medication-dosage"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Dose
            </label>
            <input
              id="medication-dosage"
              type="text"
              maxLength={120}
              value={dosage}
              onChange={(event) => {
                setDosage(event.target.value);
              }}
              placeholder="Ex.: 1 comprimido"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="medication-frequency"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Frequência
            </label>
            <input
              id="medication-frequency"
              type="text"
              maxLength={120}
              value={frequency}
              onChange={(event) => {
                setFrequency(event.target.value);
              }}
              placeholder="Ex.: 1x ao dia"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="medication-route"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Via
            </label>
            <input
              id="medication-route"
              type="text"
              maxLength={80}
              value={route}
              onChange={(event) => {
                setRoute(event.target.value);
              }}
              placeholder="Ex.: Via Oral"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="flex items-end justify-end gap-1.5 lg:col-span-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-[#1E7A84] px-3 py-1 text-xs font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar"}
            </button>
          </div>

          <div className="sm:col-span-2 lg:col-span-12">
            <label
              htmlFor="medication-notes"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Observações (opcional)
            </label>
            <input
              id="medication-notes"
              type="text"
              maxLength={2000}
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value);
              }}
              placeholder="Ex.: Tomar em jejum, prescrição externa de cardiologista..."
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>
        </form>
      )}
      {pendingRemoval !== null && (
        <ConfirmDialog
          title="Suspender medicação?"
          message={`"${pendingRemoval.name}" deixará de ser considerada em uso nas verificações de prescrição.`}
          confirmLabel="Suspender medicação"
          onCancel={() => {
            setPendingRemoval(null);
          }}
          onConfirm={() => {
            setPendingRemoval(null);
            void handleToggleActive(pendingRemoval.id, false);
          }}
        />
      )}
    </section>
  );
}
