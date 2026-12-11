"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage } from "../types";
import { examResultEntryResponseSchema } from "./exam-result-entry-dto";
import type { ExamResultEntryDto, ExamResultValuesPayload } from "./exam-result-entry-dto";
import { ExamResultValuesTable } from "./exam-result-values-table";

/** Loads a result table (`GET url`) and parses it; the error message in pt-BR otherwise. */
export async function fetchExamResultEntry(url: string): Promise<ExamResultEntryDto | string> {
  try {
    const response = await apiFetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    const json: unknown = await response.json().catch(() => null);
    const parsed = examResultEntryResponseSchema.safeParse(json);
    if (!response.ok || !parsed.success) {
      return extractApiErrorMessage(json, "Não foi possível carregar os valores do exame.");
    }
    return parsed.data.data;
  } catch {
    return "Erro de comunicação ao carregar os valores do exame.";
  }
}

/** Posts a result table to `url`; the saved table, or the error message in pt-BR. */
export async function postExamResultValues(
  url: string,
  body: object,
): Promise<ExamResultEntryDto | string> {
  try {
    const response = await apiFetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    const parsed = examResultEntryResponseSchema.safeParse(json);
    if (!response.ok || !parsed.success) {
      return extractApiErrorMessage(json, "Não foi possível salvar os valores do exame.");
    }
    return parsed.data.data;
  } catch {
    return "Erro de comunicação ao salvar os valores do exame.";
  }
}

interface ExamResultValuesEditorProps {
  readonly examOrderId: string;
  readonly onSaved: (entry: ExamResultEntryDto) => void;
  readonly onCancel: () => void;
}

/** "Valores": the result table of one exam order, loaded when opened. */
export function ExamResultValuesEditor({
  examOrderId,
  onSaved,
  onCancel,
}: ExamResultValuesEditorProps) {
  const url = `/api/v1/exam-orders/${encodeURIComponent(examOrderId)}/result-values`;
  const [entry, setEntry] = useState<ExamResultEntryDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchExamResultEntry(url).then((result) => {
      if (!active) {
        return;
      }
      if (typeof result === "string") {
        setErrorMessage(result);
      } else {
        setEntry(result);
      }
    });
    return () => {
      active = false;
    };
  }, [url]);

  async function save(payload: ExamResultValuesPayload): Promise<void> {
    setIsSaving(true);
    setErrorMessage(null);
    const result = await postExamResultValues(url, payload);
    setIsSaving(false);
    if (typeof result === "string") {
      setErrorMessage(result);
      return;
    }
    onSaved(result);
  }

  if (entry === null) {
    return errorMessage === null ? (
      <p className="py-2 text-center text-[11px] text-neutral-500">
        Carregando valores do exame...
      </p>
    ) : (
      <p
        role="alert"
        className="mt-2 rounded-lg border border-danger-300 bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-900"
      >
        {errorMessage}
      </p>
    );
  }
  return (
    <ExamResultValuesTable
      entry={entry}
      isSaving={isSaving}
      errorMessage={errorMessage}
      onSubmit={(payload) => void save(payload)}
      onCancel={onCancel}
    />
  );
}
