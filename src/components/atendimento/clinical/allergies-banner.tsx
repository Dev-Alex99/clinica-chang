"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SEVERITIES,
} from "@/db/schema/enums";
import type {
  AllergyCategory,
  AllergySeverity,
  AllergyStatus,
} from "@/db/schema/enums";
import { extractApiErrorMessage } from "./types";
import type { PatientAllergyDto } from "./types";

interface AllergiesBannerProps {
  readonly patientId: string;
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

const SEVERITY_BADGE_CLASSES: Readonly<Record<AllergySeverity, string>> = {
  MILD: "bg-amber-100 text-amber-900 border-amber-300",
  MODERATE: "bg-orange-100 text-orange-900 border-orange-300",
  SEVERE: "bg-red-600 text-white border-red-700",
  LIFE_THREATENING: "bg-red-900 text-white border-red-950 font-bold",
};

export function AllergiesBanner({ patientId }: AllergiesBannerProps) {
  const [allergies, setAllergies] = useState<readonly PatientAllergyDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [category, setCategory] = useState<AllergyCategory>("MEDICATION");
  const [substance, setSubstance] = useState("");
  const [severity, setSeverity] = useState<AllergySeverity>("MODERATE");
  const [reaction, setReaction] = useState("");

  const loadAllergies = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível carregar as alergias."));
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        setAllergies(json.data as readonly PatientAllergyDto[]);
      }
    } catch {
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
    try {
      const response = await fetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          substance: trimmedSubstance,
          severity,
          reaction: reaction.trim().length > 0 ? reaction.trim() : null,
          status: "ACTIVE",
        }),
      });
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
      const response = await fetch(`/api/v1/patients/${patientId}/allergies`, {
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

  return (
    <section
      aria-label="Alertas de Alergias do Paciente"
      className={`rounded-2xl border-2 p-4 shadow-xs transition-colors ${
        hasActive
          ? "border-red-500 bg-red-50 text-red-950"
          : "border-red-200 bg-white text-[#263547]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
              hasActive ? "bg-red-600 text-white" : "bg-red-100 text-red-700"
            }`}
            aria-hidden="true"
          >
            !
          </span>
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wide text-red-800">
              {hasActive
                ? `Alerta de Alergias Ativas (${activeAllergies.length})`
                : "Alergias Registradas"}
            </h2>
            {isLoading ? (
              <p className="text-xs text-red-700/80">Carregando alertas de alergias...</p>
            ) : !hasActive ? (
              <p className="text-xs text-[#263547]/75">
                Nenhuma alergia ativa registrada para este paciente. Confirme sempre com o paciente.
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {inactiveAllergies.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowInactive((prev) => !prev);
              }}
              className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
            >
              {showInactive
                ? "Ocultar inativas"
                : `Ver inativas (${inactiveAllergies.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowForm((prev) => !prev);
            }}
            className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            {showForm ? "Cancelar" : "+ Registrar Alergia"}
          </button>
        </div>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-400 bg-red-100 px-3 py-2 text-xs font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {hasActive && (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {activeAllergies.map((allergy) => (
            <li
              key={allergy.id}
              className="flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-white px-3 py-2.5 shadow-2xs"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-bold text-red-950">{allergy.substance}</span>
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_BADGE_CLASSES[allergy.severity]}`}
                  >
                    {SEVERITY_LABELS[allergy.severity]}
                  </span>
                </div>
                <p className="mt-0.5 text-xs font-medium text-red-800/80">
                  {CATEGORY_LABELS[allergy.category]}
                  {allergy.reaction !== null ? ` • Reação: ${allergy.reaction}` : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={togglingId === allergy.id}
                onClick={() => {
                  void handleToggleStatus(allergy.id, "RESOLVED");
                }}
                className="shrink-0 rounded-md border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {togglingId === allergy.id ? "..." : "Desativar"}
              </button>
            </li>
          ))}
        </ul>
      )}

      {showInactive && inactiveAllergies.length > 0 && (
        <div className="mt-3 border-t border-red-200 pt-3">
          <p className="mb-2 text-xs font-semibold text-red-900/70">
            Alergias Desativadas / Resolvidas
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {inactiveAllergies.map((allergy) => (
              <li
                key={allergy.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-600"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold line-through">
                    {allergy.substance}
                  </p>
                  <p className="text-[11px]">
                    {CATEGORY_LABELS[allergy.category]} • {SEVERITY_LABELS[allergy.severity]}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={togglingId === allergy.id}
                  onClick={() => {
                    void handleToggleStatus(allergy.id, "ACTIVE");
                  }}
                  className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-[#263547] hover:bg-slate-100 disabled:opacity-50"
                >
                  {togglingId === allergy.id ? "..." : "Reativar"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(event) => {
            void handleCreateAllergy(event);
          }}
          className="mt-3 grid gap-3 rounded-xl border border-red-300 bg-white p-3.5 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div>
            <label
              htmlFor="allergy-substance"
              className="mb-1 block text-xs font-semibold text-[#263547]"
            >
              Substância *
            </label>
            <input
              id="allergy-substance"
              type="text"
              required
              value={substance}
              onChange={(event) => {
                setSubstance(event.target.value);
              }}
              placeholder="Ex.: Dipirona, Penicilina, Camarão"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div>
            <label
              htmlFor="allergy-category"
              className="mb-1 block text-xs font-semibold text-[#263547]"
            >
              Categoria
            </label>
            <select
              id="allergy-category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value as AllergyCategory);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            >
              {ALLERGY_CATEGORIES.map((item) => (
                <option key={item} value={item}>
                  {CATEGORY_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="allergy-severity"
              className="mb-1 block text-xs font-semibold text-[#263547]"
            >
              Gravidade
            </label>
            <select
              id="allergy-severity"
              value={severity}
              onChange={(event) => {
                setSeverity(event.target.value as AllergySeverity);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            >
              {ALLERGY_SEVERITIES.map((item) => (
                <option key={item} value={item}>
                  {SEVERITY_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="allergy-reaction"
              className="mb-1 block text-xs font-semibold text-[#263547]"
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
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="flex justify-end gap-2 sm:col-span-2 lg:col-span-4">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#263547] hover:bg-slate-50"
            >
              Fechar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar Alergia"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
