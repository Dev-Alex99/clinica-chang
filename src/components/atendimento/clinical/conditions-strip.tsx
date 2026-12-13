"use client";

import { useMemo, useState } from "react";
import { z } from "zod";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { CONDITION_STATUSES } from "@/db/schema/enums";
import type { ConditionStatus } from "@/db/schema/enums";
import { searchConditions } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrConditionCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { extractApiErrorMessage } from "./types";
import type { PatientSummaryMedicalDto, SummaryListStatus } from "./use-patient-summary";
import { apiFetch } from "@/lib/client/api-fetch";
import { Form } from "@/components/ui/form";
import { useInlineFormFocus } from "./use-inline-form-focus";
import { RequiredMark } from "@/components/ui/field";

type ActiveProblem = PatientSummaryMedicalDto["activeProblems"][number];

const conditionHistorySchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      cid10Code: z.string().nullable(),
      clinicalStatus: z.enum(CONDITION_STATUSES),
    }),
  ),
});

type ConditionHistoryItem = z.infer<typeof conditionHistorySchema>["data"][number];

interface ConditionsStripProps {
  readonly patientId: string;
  /** The active problems of the patient summary. */
  readonly problems: readonly ActiveProblem[];
  readonly status: SummaryListStatus;
  /** Reloads the patient summary after a change, or after a failed load. */
  readonly onChanged: () => Promise<void>;
}

const CONDITION_STATUS_LABELS: Readonly<Record<ConditionStatus, string>> = {
  ACTIVE: "Ativa",
  REMISSION: "Remissão",
  RESOLVED: "Resolvida",
};

/** The patient's active problems in the workspace header, with add, resolve and reactivate. */
export function ConditionsStrip({ patientId, problems, status, onChanged }: ConditionsStripProps) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const inlineFocus = useInlineFormFocus(showForm, () => {
    setShowForm(false);
  });
  const [inactiveConditions, setInactiveConditions] = useState<
    readonly ConditionHistoryItem[] | null
  >(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<ActiveProblem | null>(null);

  const [description, setDescription] = useState("");
  const [cid10Code, setCid10Code] = useState("");
  const [notes, setNotes] = useState("");

  const conditionSuggestions = useMemo(() => searchConditions(description, 12), [description]);

  /** The resolved and in-remission conditions, loaded only when the doctor asks for them. */
  async function loadInactiveConditions(): Promise<void> {
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/conditions`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      const parsed = conditionHistorySchema.safeParse(json);
      if (!response.ok || !parsed.success) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar as condições resolvidas."),
        );
        return;
      }
      setInactiveConditions(parsed.data.data.filter((item) => item.clinicalStatus !== "ACTIVE"));
    } catch {
      setErrorMessage("Erro de comunicação ao carregar condições resolvidas.");
    }
  }

  async function handleCreateCondition(): Promise<void> {
    const trimmedDesc = description.trim();
    if (trimmedDesc.length < 2) {
      setErrorMessage("Informe o nome ou descrição da condição crônica.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const trimmedCid = cid10Code.trim().toUpperCase();
      const trimmedNotes = notes.trim();
      const response = await apiFetch(`/api/v1/patients/${patientId}/conditions`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: trimmedDesc,
          ...(trimmedCid.length > 0 ? { cid10Code: trimmedCid } : {}),
          ...(trimmedNotes.length > 0 ? { notes: trimmedNotes } : {}),
          clinicalStatus: "ACTIVE",
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível registrar a condição crônica."),
        );
        return;
      }
      setDescription("");
      setCid10Code("");
      setNotes("");
      setShowForm(false);
      await onChanged();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar condição crônica.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus(
    conditionId: string,
    targetStatus: ConditionStatus,
  ): Promise<void> {
    setTogglingId(conditionId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/conditions`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: conditionId,
          clinicalStatus: targetStatus,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível atualizar a condição crônica."),
        );
        return;
      }
      if (inactiveConditions !== null) {
        await loadInactiveConditions();
      }
      await onChanged();
    } catch {
      setErrorMessage("Erro de comunicação ao atualizar condição crônica.");
    } finally {
      setTogglingId(null);
    }
  }

  const showInactive = inactiveConditions !== null;

  return (
    <section
      aria-label="Condições Crônicas do Paciente"
      className="border-t border-neutral-200 py-2 text-neutral-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-neutral-900">
            <svg
              className="h-3.5 w-3.5 shrink-0 text-primary-700"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-11.25a.75.75 0 0 0-1.5 0v2.5h-2.5a.75.75 0 0 0 0 1.5h2.5v2.5a.75.75 0 0 0 1.5 0v-2.5h2.5a.75.75 0 0 0 0-1.5h-2.5v-2.5Z"
                clipRule="evenodd"
              />
            </svg>
            Condições crônicas:
          </span>

          {status === "error" && (
            <span className="inline-flex flex-wrap items-center gap-2 text-xs font-bold text-danger-800">
              NÃO VERIFICADAS: falha ao carregar condições
              <button
                type="button"
                onClick={() => {
                  void onChanged();
                }}
                className="min-h-7 rounded-md border border-current bg-white px-2.5 text-xs font-semibold"
              >
                Tentar novamente
              </button>
            </span>
          )}
          {status === "loading" ? (
            <span className="text-xs text-neutral-500">Carregando...</span>
          ) : status === "error" ? null : problems.length === 0 ? (
            <span className="text-xs text-neutral-500">Nenhuma condição crônica ativa</span>
          ) : (
            problems.map((condition) => (
              <span
                key={condition.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-primary-300 bg-primary-50 px-2 py-0.5 text-xs font-semibold text-neutral-900"
              >
                <span title={condition.notes ?? undefined}>
                  {condition.description}
                  {condition.code !== null ? (
                    <span className="ml-1 font-mono text-xs text-primary-700">
                      · {condition.code}
                    </span>
                  ) : null}
                  {condition.notes !== null ? (
                    <span className="sr-only">{`Observações: ${condition.notes}`}</span>
                  ) : null}
                </span>
                <button
                  type="button"
                  disabled={togglingId === condition.id}
                  aria-label={`Resolver ${condition.description}`}
                  onClick={() => {
                    setPendingRemoval(condition);
                  }}
                  className="min-h-7 rounded-full px-2 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-200/50 hover:text-neutral-900 disabled:opacity-50"
                >
                  {togglingId === condition.id ? "…" : "Resolver"}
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
                setInactiveConditions(null);
              } else {
                void loadInactiveConditions();
              }
            }}
            className="rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-xs font-semibold text-neutral-600 transition-colors hover:bg-neutral-50"
          >
            {showInactive ? "Ocultar resolvidas" : "Resolvidas"}
          </button>
          <button
            type="button"
            ref={inlineFocus.triggerRef}
            onClick={() => {
              setShowForm((prev) => !prev);
            }}
            className="rounded-md border border-primary-300 bg-white px-2 py-0.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
          >
            {showForm ? "Fechar" : "+ Condição"}
          </button>
        </div>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mt-1.5 rounded-lg border border-danger-300 bg-danger-50 px-2.5 py-1 text-xs font-medium text-danger-900"
        >
          {errorMessage}
        </div>
      )}

      {inactiveConditions !== null && inactiveConditions.length === 0 && (
        <p className="mt-1.5 text-xs text-neutral-500">Nenhuma condição resolvida.</p>
      )}
      {inactiveConditions !== null && inactiveConditions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-neutral-100 pt-1.5">
          <span className="text-xs font-semibold text-neutral-500">Anteriores:</span>
          {inactiveConditions.map((condition) => (
            <span
              key={condition.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-500"
            >
              <span className="line-through">
                {condition.description}
                {condition.cid10Code !== null ? ` · ${condition.cid10Code}` : ""}
              </span>
              <span className="text-xs text-neutral-500">
                ({CONDITION_STATUS_LABELS[condition.clinicalStatus]})
              </span>
              <button
                type="button"
                disabled={togglingId === condition.id}
                onClick={() => {
                  void handleToggleStatus(condition.id, "ACTIVE");
                }}
                className="font-semibold text-primary-700 hover:underline disabled:opacity-50"
              >
                {togglingId === condition.id ? "…" : "Reativar"}
              </button>
            </span>
          ))}
        </div>
      )}

      {showForm && (
        <Form
          ref={inlineFocus.formRef}
          onSubmit={handleCreateCondition}
          className="mt-2 grid gap-2 rounded-lg border border-neutral-200 bg-white p-2.5 sm:grid-cols-2 lg:grid-cols-12"
        >
          <div className="lg:col-span-4">
            <label
              htmlFor="condition-description"
              className="mb-0.5 block text-xs font-semibold text-neutral-900"
            >
              Condição Crônica
              <RequiredMark />
            </label>
            <AutocompleteInput<BrConditionCatalogItem>
              id="condition-description"
              required
              value={description}
              onChange={setDescription}
              items={conditionSuggestions}
              onSelect={(item) => {
                setDescription(item.name);
                setCid10Code(item.cid10Code.toUpperCase());
              }}
              getSearchText={(item) => `${item.cid10Code} ${item.category}`}
              placeholder="Ex.: Hipertensão Arterial, Diabetes Tipo 2, I10"
              ariaLabel="Condição crônica"
              emptyMessage="Condição fora do catálogo — você pode manter o texto digitado."
              className="!rounded-lg !border-neutral-200 !px-2.5 !py-1 !pr-8 !text-xs !text-neutral-900"
              renderOption={(item) => (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-neutral-900">
                      {item.name}
                    </span>
                    <span className="block truncate text-xs text-neutral-900/65">
                      {item.category}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-md bg-primary-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary-700">
                    {item.cid10Code}
                  </span>
                </div>
              )}
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="condition-cid10"
              className="mb-0.5 block text-xs font-semibold text-neutral-900"
            >
              CID-10 (opcional)
            </label>
            <input
              id="condition-cid10"
              type="text"
              maxLength={10}
              value={cid10Code}
              onChange={(event) => {
                setCid10Code(event.target.value.toUpperCase());
              }}
              placeholder="Ex.: I10"
              className="w-full rounded-lg border border-neutral-200 px-2.5 py-1 font-mono text-xs uppercase text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="condition-notes"
              className="mb-0.5 block text-xs font-semibold text-neutral-900"
            >
              Observações (opcional)
            </label>
            <input
              id="condition-notes"
              type="text"
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value);
              }}
              placeholder="Ex.: Em uso de Losartana 50mg/dia"
              className="w-full rounded-lg border border-neutral-200 px-2.5 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div className="flex items-end justify-end gap-1.5 lg:col-span-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
              }}
              className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </Form>
      )}
      {pendingRemoval !== null && (
        <ConfirmDialog
          title="Resolver condição?"
          message={`"${pendingRemoval.description}" deixará de aparecer como condição ativa.`}
          confirmLabel="Marcar como resolvida"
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
