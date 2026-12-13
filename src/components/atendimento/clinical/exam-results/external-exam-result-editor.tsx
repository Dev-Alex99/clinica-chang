"use client";

import { Form } from "@/components/ui/form";
import { useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { searchExams } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrExamCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import type { ExamResultEntryDto, ExamResultValuesPayload } from "./exam-result-entry-dto";
import { fetchExamResultEntry, postExamResultValues } from "./exam-result-values-editor";
import { ExamResultValuesTable } from "./exam-result-values-table";
import { RequiredMark } from "@/components/ui/field";

interface ExternalExamResultEditorProps {
  readonly patientId: string;
  readonly onSaved: (entry: ExamResultEntryDto) => void;
  readonly onCancel: () => void;
}

/**
 * "Registrar resultado externo" (spec 04, D4): a result the patient brought without an order of the
 * clinic. The doctor names the exam, gets its table, and saving creates the order with its values.
 */
export function ExternalExamResultEditor({
  patientId,
  onSaved,
  onCancel,
}: ExternalExamResultEditorProps) {
  const idPrefix = useId();
  const url = `/api/v1/patients/${encodeURIComponent(patientId)}/external-exam-results`;
  const [examName, setExamName] = useState("");
  const [entry, setEntry] = useState<ExamResultEntryDto | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const suggestions = useMemo(() => searchExams(examName, 12), [examName]);

  async function loadTable(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (examName.trim().length < 2) {
      setErrorMessage("Informe o nome do exame.");
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    const result = await fetchExamResultEntry(
      `${url}?examName=${encodeURIComponent(examName.trim())}`,
    );
    setIsBusy(false);
    if (typeof result === "string") {
      setErrorMessage(result);
    } else {
      setEntry(result);
    }
  }

  async function save(payload: ExamResultValuesPayload): Promise<void> {
    setIsBusy(true);
    setErrorMessage(null);
    const result = await postExamResultValues(url, { ...payload, examName: examName.trim() });
    setIsBusy(false);
    if (typeof result === "string") {
      setErrorMessage(result);
      return;
    }
    onSaved(result);
  }

  if (entry !== null) {
    return (
      <div className="rounded-lg border border-neutral-200 bg-white p-2.5">
        <p className="text-xs font-bold text-neutral-900">Resultado externo — {examName.trim()}</p>
        <ExamResultValuesTable
          entry={entry}
          isSaving={isBusy}
          errorMessage={errorMessage}
          onSubmit={(payload) => void save(payload)}
          onCancel={onCancel}
        />
      </div>
    );
  }
  return (
    <Form
      onSubmit={loadTable}
      aria-labelledby={`${idPrefix}-title`}
      className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5"
    >
      <h4 id={`${idPrefix}-title`} className="text-xs font-bold text-neutral-900">
        Registrar resultado externo
      </h4>
      <div>
        <label
          htmlFor={`${idPrefix}-exam`}
          className="mb-0.5 block text-sm font-medium text-neutral-800"
        >
          Exame trazido pelo paciente
          <RequiredMark />
        </label>
        <AutocompleteInput<BrExamCatalogItem>
          id={`${idPrefix}-exam`}
          required
          value={examName}
          onChange={setExamName}
          items={suggestions}
          onSelect={(item) => {
            setExamName(item.name);
          }}
          getSearchText={(item) => item.category}
          placeholder="Ex.: Hemograma Completo, Perfil lipídico..."
          ariaLabel="Exame trazido pelo paciente"
          emptyMessage="Exame fora do catálogo: adicione os analitos um a um."
          className="!rounded-lg !border-neutral-200 !px-2.5 !py-1.5 !pr-8 !text-xs !text-neutral-900"
          renderOption={(item) => (
            <span className="truncate text-xs font-semibold text-neutral-900">{item.name}</span>
          )}
        />
      </div>
      {errorMessage !== null && (
        <p
          role="alert"
          className="rounded-lg border border-danger-300 bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-900"
        >
          {errorMessage}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isBusy}
          className="rounded-lg bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isBusy ? "Carregando..." : "Lançar valores"}
        </button>
      </div>
    </Form>
  );
}
