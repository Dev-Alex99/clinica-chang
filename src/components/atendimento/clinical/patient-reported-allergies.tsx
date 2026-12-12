"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import type { PatientAllergyReportDto } from "./api-schemas";
import { extractApiErrorMessage } from "./types";

export const REPORTED_ALLERGIES_LABEL = "Relatadas pelo paciente — não verificadas";

const MIN_DISMISS_REASON_LENGTH = 5;
const DISMISS_REASON_REQUIRED_MESSAGE = "Informe o motivo do descarte (mínimo de 5 caracteres).";

export function allergyReportReviewUrl(patientId: string, reportId: string): string {
  return `/api/v1/patients/${encodeURIComponent(patientId)}/allergy-reports/${encodeURIComponent(reportId)}/review`;
}

interface ReportedAllergiesGroupProps {
  readonly reports: readonly PatientAllergyReportDto[];
  readonly disabled: boolean;
  readonly onRegister: (report: PatientAllergyReportDto) => void;
  readonly onDismiss: (report: PatientAllergyReportDto) => void;
}

/** What the patient declared (e.g. in pre-registration), awaiting the doctor's review. */
export function ReportedAllergiesGroup({
  reports,
  disabled,
  onRegister,
  onDismiss,
}: ReportedAllergiesGroupProps) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="mt-1.5 flex flex-wrap items-start gap-1.5 border-t border-warning-300/70 pt-1.5"
    >
      <span
        id={labelId}
        className="py-0.5 text-xs font-bold uppercase tracking-wide text-warning-800"
      >
        {REPORTED_ALLERGIES_LABEL}
      </span>
      <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {reports.map((report) => (
          <li
            key={report.id}
            className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-warning-500 bg-warning-50 px-2 py-0.5 text-xs text-warning-950"
          >
            <span className="min-w-0 break-words font-semibold">{report.reportedText}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onRegister(report);
              }}
              className="min-h-7 rounded-md bg-danger-700 px-2 text-xs font-semibold text-white hover:bg-danger-800 disabled:opacity-50"
            >
              Registrar alergia
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onDismiss(report);
              }}
              className="min-h-7 rounded-md border border-warning-400 bg-white px-2 text-xs font-semibold text-warning-900 hover:bg-warning-100 disabled:opacity-50"
            >
              Descartar
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface DismissAllergyReportDialogProps {
  readonly patientId: string;
  readonly report: PatientAllergyReportDto;
  readonly onCancel: () => void;
  readonly onDismissed: () => void;
}

/** Dismissing a report is final, so the doctor must say why. */
export function DismissAllergyReportDialog({
  patientId,
  report,
  onCancel,
  onDismissed,
}: DismissAllergyReportDialogProps) {
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_DISMISS_REASON_LENGTH) {
      setErrorMessage(DISMISS_REASON_REQUIRED_MESSAGE);
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(allergyReportReviewUrl(patientId, report.id), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outcome: "DISMISSED", reason: trimmedReason }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível descartar o relato."));
        return;
      }
      onDismissed();
    } catch {
      setErrorMessage("Erro de comunicação ao descartar o relato.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onCancel}
      busy={isSubmitting}
      className="max-w-md rounded-2xl border-neutral-200 p-6"
    >
      <form
        method="post"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <h2 id={titleId} className="text-lg font-bold text-neutral-900">
          Descartar alergia relatada?
        </h2>
        <p className="mt-2 text-sm text-neutral-900/85">
          “{report.reportedText}” deixará de gerar alertas nas prescrições. Esta revisão não pode
          ser desfeita.
        </p>
        <label htmlFor={reasonId} className="mt-4 block text-xs font-semibold text-neutral-900">
          Motivo do descarte
        </label>
        <textarea
          id={reasonId}
          data-autofocus
          value={reason}
          maxLength={500}
          rows={3}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          className="mt-1 w-full rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
        />
        {errorMessage !== null && (
          <p role="alert" className="mt-2 text-xs font-medium text-danger-800">
            {errorMessage}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            data-dialog-dismiss
            disabled={isSubmitting}
            onClick={onCancel}
            className="min-h-10 rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-10 rounded-xl bg-danger-700 px-4 py-2 text-sm font-semibold text-white hover:bg-danger-800 disabled:opacity-60"
          >
            {isSubmitting ? "Descartando..." : "Descartar relato"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
