"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  CHART_ACCESS_NOTE_MAX_LENGTH,
  CHART_ACCESS_REASON_LABELS,
  CHART_ACCESS_REASONS,
} from "@/lib/clinical/chart-access-reasons";
import type { ChartAccessReason } from "@/lib/clinical/chart-access-reasons";

const TITLE_ID = "chart-access-reason-title";

function apiErrorMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return null;
  }
  const { error } = body;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return null;
}

interface ChartAccessReasonDialogProps {
  readonly patientId: string;
  readonly onGranted: () => void;
  readonly onCancel: () => void;
}

/**
 * Asks why the professional opens a chart without an encounter today (spec 03, D5). The reason
 * is audited and opens the chart until the end of the clinic day.
 */
export function ChartAccessReasonDialog({
  patientId,
  onGranted,
  onCancel,
}: ChartAccessReasonDialogProps) {
  const [reason, setReason] = useState<ChartAccessReason | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (reason === null) {
      setError("Selecione o motivo do acesso.");
      return;
    }
    if (reason === "OTHER" && note.trim().length === 0) {
      setError("Descreva o motivo do acesso.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await apiFetch(
        `/api/v1/patients/${encodeURIComponent(patientId)}/chart-access`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reasonCode: reason,
            reasonNote: note.trim().length > 0 ? note.trim() : null,
          }),
        },
      );
      if (response.ok) {
        onGranted();
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      setError(apiErrorMessage(body) ?? "Não foi possível registrar o motivo do acesso.");
    } catch {
      setError("Erro de comunicação ao registrar o motivo do acesso.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalDialog
      labelledBy={TITLE_ID}
      onClose={onCancel}
      busy={isSubmitting}
      className="max-w-lg rounded-2xl border-neutral-200 p-5"
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <h2 id={TITLE_ID} className="text-base font-bold text-neutral-900">
          Motivo do acesso ao prontuário
        </h2>
        <p className="mt-1 text-sm text-neutral-900/80">
          Você não tem atendimento com este paciente hoje. O motivo fica registrado na auditoria e
          vale até o fim do dia.
        </p>
        <fieldset className="mt-3 space-y-1.5">
          <legend className="sr-only">Motivo</legend>
          {CHART_ACCESS_REASONS.map((code, index) => (
            <label key={code} className="flex min-h-9 items-center gap-2 text-sm text-neutral-900">
              <input
                type="radio"
                name="chart-access-reason"
                value={code}
                checked={reason === code}
                onChange={() => setReason(code)}
                {...(index === 0 ? { "data-autofocus": true } : {})}
              />
              {CHART_ACCESS_REASON_LABELS[code]}
            </label>
          ))}
        </fieldset>
        <label className="mt-3 block text-sm font-semibold text-neutral-900">
          {reason === "OTHER" ? "Descrição do motivo" : "Observação (opcional)"}
          <textarea
            value={note}
            maxLength={CHART_ACCESS_NOTE_MAX_LENGTH}
            required={reason === "OTHER"}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            className="mt-1 block w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm font-normal"
          />
        </label>
        {error !== null && (
          <p role="alert" className="mt-2 text-sm font-semibold text-danger-800">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-10 rounded-lg border border-neutral-200 px-3 text-sm font-semibold text-neutral-900 hover:bg-primary-50"
          >
            Voltar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-10 rounded-lg bg-primary-600 px-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            {isSubmitting ? "Registrando..." : "Abrir prontuário"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
