"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SEVERITIES,
} from "@/db/schema/enums";
import type {
  AllergyCategory,
  AllergySeverity,
  AllergyStatus,
} from "@/db/schema/enums";
import {
  normalizeSearchText,
  searchAllergens,
} from "@/lib/catalogs/br-clinical-catalogs";
import type { BrAllergenCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { extractApiErrorMessage } from "./types";
import type { PatientAllergyDto } from "./types";
import { patientAllergyListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { PatientAllergyReportDto } from "./api-schemas";
import {
  allergyReportReviewUrl,
  DismissAllergyReportDialog,
  ReportedAllergiesGroup,
} from "./patient-reported-allergies";
import { apiFetch } from "@/lib/client/api-fetch";

interface AllergiesBannerProps {
  readonly patientId: string;
  readonly embedded?: boolean;
}

const CATEGORY_LABELS: Readonly<Record<AllergyCategory, string>> = {
  MEDICATION: "Medicamento",
  FOOD: "Alimento",
  ENVIRONMENTAL: "Ambiental",
  LATEX: "Látex",
  CONTRAST: "Contraste",
  OTHER: "Outro",
};

const SEVERITY_LABELS: Readonly<Record<AllergySeverity, string>> = {
  MILD: "Leve",
  MODERATE: "Moderada",
  SEVERE: "Grave",
  LIFE_THREATENING: "Risco de Vida",
};

const SEVERITY_CHIP_CLASSES: Readonly<Record<AllergySeverity, string>> = {
  MILD: "border-red-300 bg-white text-red-900",
  MODERATE: "border-red-400 bg-red-100 text-red-950",
  SEVERE: "border-red-700 bg-red-600 text-white",
  LIFE_THREATENING: "border-red-950 bg-red-900 text-white font-bold",
};

function mapCatalogAllergenCategory(item: BrAllergenCatalogItem): AllergyCategory {
  const normalizedName = normalizeSearchText(item.name);
  if (normalizedName.includes("latex")) {
    return "LATEX";
  }
  if (normalizedName.includes("contraste")) {
    return "CONTRAST";
  }
  switch (item.category) {
    case "Medicamento":
      return "MEDICATION";
    case "Alimento":
      return "FOOD";
    case "Ambiental":
      return "ENVIRONMENTAL";
    case "Inseto":
    case "Contato":
      return "OTHER";
  }
}

export function AllergiesBanner({ patientId, embedded = false }: AllergiesBannerProps) {
  const [allergies, setAllergies] = useState<readonly PatientAllergyDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<PatientAllergyDto | null>(null);
  const [reports, setReports] = useState<readonly PatientAllergyReportDto[]>([]);
  const [confirmingReport, setConfirmingReport] = useState<PatientAllergyReportDto | null>(null);
  const [dismissingReport, setDismissingReport] = useState<PatientAllergyReportDto | null>(null);

  const [category, setCategory] = useState<AllergyCategory>("MEDICATION");
  const [substance, setSubstance] = useState("");
  const [severity, setSeverity] = useState<AllergySeverity>("MODERATE");
  const [reaction, setReaction] = useState("");

  const allergenSuggestions = useMemo(
    () => searchAllergens(substance, 12),
    [substance],
  );

  const loadAllergies = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    setHasLoadFailed(false);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setHasLoadFailed(true);
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível carregar as alergias."));
        return;
      }
      const parsed = patientAllergyListResponseSchema.safeParse(json);
      if (!parsed.success) {
        setHasLoadFailed(true);
        setErrorMessage(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setAllergies(parsed.data.data);
      setReports(parsed.data.patientReported);
    } catch {
      setHasLoadFailed(true);
      setErrorMessage("Erro de comunicação ao carregar alergias do paciente.");
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadAllergies();
  }, [loadAllergies]);

  async function handleCreateAllergy(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedSubstance = substance.trim();
    if (trimmedSubstance.length === 0) {
      setErrorMessage("Informe a substância alérgica.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    const allergy = {
      category,
      substance: trimmedSubstance,
      severity,
      reaction: reaction.trim().length > 0 ? reaction.trim() : null,
      status: "ACTIVE",
    };
    try {
      // Registering a patient's report confirms it in the same request.
      const response = await apiFetch(
        confirmingReport === null
          ? `/api/v1/patients/${patientId}/allergies`
          : allergyReportReviewUrl(patientId, confirmingReport.id),
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            confirmingReport === null ? allergy : { outcome: "CONFIRMED", allergies: [allergy] },
          ),
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível registrar a alergia."));
        return;
      }
      setSubstance("");
      setReaction("");
      setCategory("MEDICATION");
      setSeverity("MODERATE");
      setShowForm(false);
      setConfirmingReport(null);
      notifyPatientSafetyChanged();
      await loadAllergies();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar alergia.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus(
    allergyId: string,
    targetStatus: AllergyStatus,
  ): Promise<void> {
    setTogglingId(allergyId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: allergyId,
          status: targetStatus,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível atualizar a alergia."));
        return;
      }
      notifyPatientSafetyChanged();
      await loadAllergies();
    } catch {
      setErrorMessage("Erro de comunicação ao atualizar alergia.");
    } finally {
      setTogglingId(null);
    }
  }

  const activeAllergies = allergies.filter((item) => item.status === "ACTIVE");
  const inactiveAllergies = allergies.filter((item) => item.status !== "ACTIVE");
  const hasActive = activeAllergies.length > 0;
  const isAlerting = hasActive || hasLoadFailed || reports.length > 0;

  function startConfirmingReport(report: PatientAllergyReportDto): void {
    setConfirmingReport(report);
    setSubstance(report.reportedText);
    setReaction("");
    setCategory("MEDICATION");
    setSeverity("MODERATE");
    setShowForm(true);
  }

  const wrapperClass = embedded
    ? `border-t px-4 py-1.5 transition-colors ${
        isAlerting
          ? "border-red-300 bg-red-50 text-red-950"
          : "border-[#E6F6F8] bg-[#F8FCFD] text-[#263547]"
      }`
    : `rounded-xl border px-4 py-2 shadow-2xs transition-colors ${
        isAlerting
          ? "border-red-400 bg-red-50 text-red-950"
          : "border-[#C3E7EC] bg-white text-[#263547]"
      }`;

  return (
    <section aria-label="Alertas de Alergias do Paciente" className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-[11px] font-bold uppercase tracking-wide ${
              isAlerting ? "text-red-800" : "text-slate-500"
            }`}
          >
            <svg
              className={`h-3.5 w-3.5 shrink-0 ${isAlerting ? "text-red-600" : "text-slate-500"}`}
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 6a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 6Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                clipRule="evenodd"
              />
            </svg>
            Alergias:
          </span>

          {hasLoadFailed && !isLoading && (
            <span className="inline-flex flex-wrap items-center gap-2 text-xs font-bold text-red-800">
              NÃO VERIFICADAS: falha ao carregar alergias
              <button
                type="button"
                onClick={() => {
                  void loadAllergies();
                }}
                className="min-h-7 rounded-md border border-current bg-white px-2.5 text-[11px] font-semibold"
              >
                Tentar novamente
              </button>
            </span>
          )}
          {isLoading ? (
            <span className="text-xs text-slate-500">Carregando...</span>
          ) : !hasActive && hasLoadFailed ? null : !hasActive ? (
            <span className="text-xs text-slate-500">Sem alergias ativas</span>
          ) : (
            activeAllergies.map((allergy) => {
              const isDarkChip =
                allergy.severity === "SEVERE" || allergy.severity === "LIFE_THREATENING";
              return (
                <span
                  key={allergy.id}
                  title={`${CATEGORY_LABELS[allergy.category]}${allergy.reaction !== null ? ` • Reação: ${allergy.reaction}` : ""}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold ${SEVERITY_CHIP_CLASSES[allergy.severity]}`}
                >
                  <span>
                    {allergy.substance} · {SEVERITY_LABELS[allergy.severity]}
                    {allergy.reaction !== null ? ` (${allergy.reaction})` : ""}
                  </span>
                  <button
                    type="button"
                    disabled={togglingId === allergy.id}
                    aria-label={`Desativar alergia a ${allergy.substance}`}
                    onClick={() => {
                      setPendingRemoval(allergy);
                    }}
                    className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-full text-base leading-none transition-colors disabled:opacity-50 ${
                      isDarkChip
                        ? "text-red-100 hover:bg-red-800 hover:text-white"
                        : "text-red-700 hover:bg-red-200 hover:text-red-950"
                    }`}
                  >
                    {togglingId === allergy.id ? "…" : "×"}
                  </button>
                </span>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {inactiveAllergies.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowInactive((prev) => !prev);
              }}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-50"
            >
              {showInactive
                ? "Ocultar inativas"
                : `Inativas (${inactiveAllergies.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowForm((prev) => !prev);
              setConfirmingReport(null);
            }}
            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 ${
              hasActive
                ? "bg-red-700 text-white hover:bg-red-800"
                : "border border-red-200 bg-white text-red-700 hover:bg-red-50"
            }`}
          >
            {showForm ? "Fechar" : "+ Alergia"}
          </button>
        </div>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mt-1.5 rounded-lg border border-red-300 bg-red-100 px-2.5 py-1 text-xs font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {reports.length > 0 && (
        <ReportedAllergiesGroup
          reports={reports}
          disabled={isSubmitting}
          onRegister={startConfirmingReport}
          onDismiss={setDismissingReport}
        />
      )}

      {showInactive && inactiveAllergies.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-red-200/70 pt-1.5">
          <span className="text-[11px] font-semibold text-slate-500">Inativas:</span>
          {inactiveAllergies.map((allergy) => (
            <span
              key={allergy.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500"
            >
              <span className="line-through">
                {allergy.substance} · {SEVERITY_LABELS[allergy.severity]}
              </span>
              <button
                type="button"
                disabled={togglingId === allergy.id}
                onClick={() => {
                  void handleToggleStatus(allergy.id, "ACTIVE");
                }}
                className="font-semibold text-[#1E7A84] hover:underline disabled:opacity-50"
              >
                {togglingId === allergy.id ? "…" : "Reativar"}
              </button>
            </span>
          ))}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(event) => {
            void handleCreateAllergy(event);
          }}
          className="mt-2 grid gap-2 rounded-xl border border-red-200 bg-white p-2.5 sm:grid-cols-2 lg:grid-cols-12"
        >
          {confirmingReport !== null && (
            <p className="text-[11px] text-amber-900 sm:col-span-2 lg:col-span-12">
              Relato do paciente: “{confirmingReport.reportedText}”. Ajuste a substância antes de salvar.
            </p>
          )}
          <div className="lg:col-span-3">
            <label
              htmlFor="allergy-substance"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Substância *
            </label>
            <AutocompleteInput<BrAllergenCatalogItem>
              id="allergy-substance"
              required
              value={substance}
              onChange={setSubstance}
              items={allergenSuggestions}
              onSelect={(item) => {
                setSubstance(item.name);
                setCategory(mapCatalogAllergenCategory(item));
                if (
                  reaction.trim().length === 0 &&
                  item.defaultReaction !== undefined &&
                  item.defaultReaction.trim().length > 0
                ) {
                  setReaction(item.defaultReaction);
                }
              }}
              getSearchText={(item) => `${item.category} ${item.defaultReaction ?? ""}`}
              placeholder="Ex.: Dipirona, Penicilina, Látex"
              ariaLabel="Substância alérgica"
              emptyMessage="Substância fora do catálogo — pressione Salvar para manter o texto."
              className="!rounded-lg !border-slate-300 !px-2.5 !py-1 !pr-8 !text-xs !text-[#263547]"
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
                  {item.defaultReaction !== undefined && (
                    <span className="truncate text-[11px] text-[#263547]/65">
                      Reação típica: {item.defaultReaction}
                    </span>
                  )}
                </div>
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="allergy-category"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Categoria
            </label>
            <select
              id="allergy-category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value as AllergyCategory);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            >
              {ALLERGY_CATEGORIES.map((item) => (
                <option key={item} value={item}>
                  {CATEGORY_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="allergy-severity"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Gravidade
            </label>
            <select
              id="allergy-severity"
              value={severity}
              onChange={(event) => {
                setSeverity(event.target.value as AllergySeverity);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            >
              {ALLERGY_SEVERITIES.map((item) => (
                <option key={item} value={item}>
                  {SEVERITY_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="allergy-reaction"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Reação Observada
            </label>
            <input
              id="allergy-reaction"
              type="text"
              value={reaction}
              onChange={(event) => {
                setReaction(event.target.value);
              }}
              placeholder="Ex.: Urticária, angioedema"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="flex items-end justify-end gap-1.5 lg:col-span-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setConfirmingReport(null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-red-700 px-3 py-1 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </form>
      )}
      {dismissingReport !== null && (
        <DismissAllergyReportDialog
          patientId={patientId}
          report={dismissingReport}
          onCancel={() => {
            setDismissingReport(null);
          }}
          onDismissed={() => {
            setDismissingReport(null);
            notifyPatientSafetyChanged();
            void loadAllergies();
          }}
        />
      )}
      {pendingRemoval !== null && (
        <ConfirmDialog
          title="Desativar alergia?"
          message={`"${pendingRemoval.substance}" deixará de gerar alertas de segurança nas prescrições.`}
          confirmLabel="Desativar alergia"
          onCancel={() => {
            setPendingRemoval(null);
          }}
          onConfirm={() => {
            setPendingRemoval(null);
            void handleToggleStatus(pendingRemoval.id, "RESOLVED");
          }}
        />
      )}
    </section>
  );
}
