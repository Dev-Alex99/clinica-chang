"use client";

import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  AllergyFields,
  allergyRequestFromDraft,
  emptyAllergyDraft,
  SUBSTANCE_REQUIRED_MESSAGE,
} from "./allergy-fields";
import type { AllergyDraft } from "./allergy-fields";
import type { PatientAllergyReportDto } from "./api-schemas";
import { allergyReportReviewUrl } from "./patient-reported-allergies";
import { extractApiErrorMessage } from "./types";

/** Same cap as `reviewAllergyReportSchema`. */
const MAX_ALLERGIES_PER_REPORT = 10;

interface DraftRow {
  readonly key: number;
  readonly draft: AllergyDraft;
}

interface ConfirmAllergyReportFormProps {
  readonly patientId: string;
  readonly report: PatientAllergyReportDto;
  readonly onCancel: () => void;
  readonly onConfirmed: () => void;
}

/**
 * Turns one patient report into one or more recorded allergies ("Dipirona e pólen" is two), sent
 * together so the report is confirmed in a single request.
 */
export function ConfirmAllergyReportForm({
  patientId,
  report,
  onCancel,
  onConfirmed,
}: ConfirmAllergyReportFormProps) {
  const introId = useId();
  const nextKey = useRef(1);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [rows, setRows] = useState<readonly DraftRow[]>([
    { key: 0, draft: emptyAllergyDraft(report.reportedText) },
  ]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateRow(key: number, draft: AllergyDraft): void {
    setRows((current) => current.map((row) => (row.key === key ? { key, draft } : row)));
  }

  function addRow(): void {
    const key = nextKey.current;
    nextKey.current += 1;
    setRows((current) => [...current, { key, draft: emptyAllergyDraft() }]);
  }

  function removeRow(key: number): void {
    setRows((current) => current.filter((row) => row.key !== key));
    addButtonRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (rows.some((row) => row.draft.substance.trim().length === 0)) {
      setErrorMessage(SUBSTANCE_REQUIRED_MESSAGE);
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(allergyReportReviewUrl(patientId, report.id), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outcome: "CONFIRMED",
          allergies: rows.map((row) => allergyRequestFromDraft(row.draft)),
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível registrar a alergia."));
        return;
      }
      onConfirmed();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar alergia.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form
      method="post"
      noValidate
      aria-describedby={introId}
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="mt-2 rounded-lg border border-danger-200 bg-white p-2.5"
    >
      <p id={introId} className="text-xs text-warning-900">
        Relato do paciente: “{report.reportedText}”. Ajuste a substância antes de salvar e registre
        uma alergia para cada substância relatada.
      </p>
      {rows.map((row, index) => (
        <fieldset
          key={row.key}
          className="mt-2 grid gap-2 border-t border-danger-100 pt-1.5 first-of-type:border-t-0 sm:grid-cols-2 lg:grid-cols-12"
        >
          <legend className="text-xs font-bold uppercase tracking-wide text-danger-800">
            Alergia {index + 1}
          </legend>
          <AllergyFields
            draft={row.draft}
            autoFocus={row.key !== 0}
            onChange={(draft) => {
              updateRow(row.key, draft);
            }}
          />
          <div className="flex items-end lg:col-span-2">
            {rows.length > 1 && (
              <button
                type="button"
                aria-label={`Remover alergia ${index + 1}`}
                onClick={() => {
                  removeRow(row.key);
                }}
                className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
              >
                Remover
              </button>
            )}
          </div>
        </fieldset>
      ))}
      {errorMessage !== null && (
        <p role="alert" className="mt-2 text-xs font-medium text-danger-800">
          {errorMessage}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
        <button
          ref={addButtonRef}
          type="button"
          disabled={rows.length >= MAX_ALLERGIES_PER_REPORT}
          onClick={addRow}
          className="rounded-lg border border-danger-200 bg-white px-2.5 py-1 text-xs font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-50"
        >
          + Adicionar outra alergia
        </button>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-lg bg-danger-700 px-3 py-1 text-xs font-semibold text-white hover:bg-danger-800 disabled:opacity-60"
          >
            {isSubmitting ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </div>
    </form>
  );
}
