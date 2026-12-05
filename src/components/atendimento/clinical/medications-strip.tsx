"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { searchMedications } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { extractApiErrorMessage, formatBirthDatePtBr } from "./types";
import type { ProfessionalDto } from "./types";
import { apiFetch } from "@/lib/client/api-fetch";

interface MedicationsStripProps {
  readonly patientId: string;
}

interface PatientMedicationDto {
  readonly id: string;
  readonly patientId: string;
  readonly medicationName: string;
  readonly dosage: string | null;
  readonly frequency: string | null;
  readonly route: string | null;
  readonly isContinuous: boolean;
  readonly isActive: boolean;
  readonly startedAt: string | null;
  readonly stoppedAt: string | null;
  readonly notes: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly recordedByProfessional?: ProfessionalDto;
}

function formatMedicationPillSummary(medication: PatientMedicationDto): string {
  const parts: string[] = [medication.medicationName];
  if (medication.dosage !== null && medication.dosage.trim().length > 0) {
    parts.push(medication.dosage.trim());
  }
  if (medication.frequency !== null && medication.frequency.trim().length > 0) {
    parts.push(medication.frequency.trim());
  }
  return parts.join(" · ");
}

function buildMedicationTooltip(medication: PatientMedicationDto): string | undefined {
  const details: string[] = [];
  if (medication.route !== null && medication.route.trim().length > 0) {
    details.push(`Via: ${medication.route}`);
  }
  if (medication.startedAt !== null && medication.startedAt.trim().length > 0) {
    details.push(`Início: ${formatBirthDatePtBr(medication.startedAt)}`);
  }
  if (medication.notes !== null && medication.notes.trim().length > 0) {
    details.push(`Obs.: ${medication.notes}`);
  }
  return details.length > 0 ? details.join(" • ") : undefined;
}

export function MedicationsStrip({ patientId }: MedicationsStripProps) {
  const [medications, setMedications] = useState<readonly PatientMedicationDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<PatientMedicationDto | null>(null);

  const [medicationName, setMedicationName] = useState("");
  const [dosage, setDosage] = useState("");
  const [frequency, setFrequency] = useState("");
  const [route, setRoute] = useState("");
  const [notes, setNotes] = useState("");

  const medicationSuggestions = useMemo(
    () => searchMedications(medicationName, 12),
    [medicationName],
  );

  const loadMedications = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    setHasLoadFailed(false);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setHasLoadFailed(true);
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar as medicações em uso."),
        );
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        setMedications(json.data as readonly PatientMedicationDto[]);
      } else {
        setHasLoadFailed(true);
      }
    } catch {
      setHasLoadFailed(true);
      setErrorMessage("Erro de comunicação ao carregar medicações em uso.");
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadMedications();
  }, [loadMedications]);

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
      await loadMedications();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar medicação em uso.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleActive(
    medicationId: string,
    targetActive: boolean,
  ): Promise<void> {
    setTogglingId(medicationId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: medicationId,
          isActive: targetActive,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível atualizar a medicação."),
        );
        return;
      }
      notifyPatientSafetyChanged();
      await loadMedications();
    } catch {
      setErrorMessage("Erro de comunicação ao atualizar medicação.");
    } finally {
      setTogglingId(null);
    }
  }

  const activeMedications = medications.filter((item) => item.isActive);
  const inactiveMedications = medications.filter((item) => !item.isActive);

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

          {hasLoadFailed && !isLoading && (
            <span className="inline-flex flex-wrap items-center gap-2 text-xs font-bold text-red-800">
              NÃO VERIFICADAS: falha ao carregar medicações
              <button
                type="button"
                onClick={() => {
                  void loadMedications();
                }}
                className="min-h-7 rounded-md border border-current bg-white px-2.5 text-[11px] font-semibold"
              >
                Tentar novamente
              </button>
            </span>
          )}
          {isLoading ? (
            <span className="text-xs text-slate-500">Carregando...</span>
          ) : activeMedications.length === 0 && hasLoadFailed ? null : activeMedications.length === 0 ? (
            <span className="text-xs text-slate-500">Nenhuma medicação contínua registrada</span>
          ) : (
            activeMedications.map((medication) => (
              <span
                key={medication.id}
                title={buildMedicationTooltip(medication)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold text-[#263547]"
              >
                <span>{formatMedicationPillSummary(medication)}</span>
                <button
                  type="button"
                  disabled={togglingId === medication.id}
                  aria-label={`Suspender ${medication.medicationName}`}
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
          {inactiveMedications.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowInactive((prev) => !prev);
              }}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-50"
            >
              {showInactive
                ? "Ocultar suspensas"
                : `Suspensas (${inactiveMedications.length})`}
            </button>
          )}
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

      {showInactive && inactiveMedications.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-[#E6F6F8] pt-1.5">
          <span className="text-[11px] font-semibold text-slate-500">Suspensas:</span>
          {inactiveMedications.map((medication) => (
            <span
              key={medication.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500"
            >
              <span className="line-through">
                {formatMedicationPillSummary(medication)}
              </span>
              {medication.stoppedAt !== null && (
                <span className="text-[10px] tabular-nums text-slate-500">
                  (até {formatBirthDatePtBr(medication.stoppedAt)})
                </span>
              )}
              <button
                type="button"
                disabled={togglingId === medication.id}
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
          message={`"${pendingRemoval.medicationName}" deixará de ser considerada em uso nas verificações de prescrição.`}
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
