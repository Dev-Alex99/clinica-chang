"use client";

import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import type { PrescriptionSafetyAlertDto } from "./api-schemas";
import { CriticalBadge } from "@/components/shared/status-badge";

const JUSTIFICATION_MIN_LENGTH = 10;
const JUSTIFICATION_MAX_LENGTH = 500;
const JUSTIFICATION_REQUIRED_MESSAGE = "Informe a justificativa clínica (mínimo de 10 caracteres).";

/** One safety alert (allergy, cross-reactivity, interaction or duplicate), CRITICAL in red. */
export function SafetyAlertCard({ alert }: { readonly alert: PrescriptionSafetyAlertDto }) {
  const isCritical = alert.severity === "CRITICAL";
  return (
    <div
      className={
        isCritical
          ? "flex items-start gap-2 rounded-xl border border-danger-300 bg-danger-50 px-3 py-2 text-danger-900"
          : "flex items-start gap-2 rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-warning-900"
      }
    >
      <svg
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className={
          isCritical
            ? "mt-0.5 h-4 w-4 shrink-0 text-danger-700"
            : "mt-0.5 h-4 w-4 shrink-0 text-warning-700"
        }
      >
        <path
          d="M10 2.5L18 16.5H2L10 2.5Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M10 7.5V11.25M10 14H10.01"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold leading-snug">
          {isCritical && <CriticalBadge className="mr-1.5 align-[1px]" />}
          {alert.titlePt}
        </p>
        <p
          className={
            isCritical
              ? "mt-0.5 text-xs leading-snug text-danger-900/90"
              : "mt-0.5 text-xs leading-snug text-warning-900/90"
          }
        >
          {alert.messagePt}
        </p>
      </div>
    </div>
  );
}

export interface PrescriptionSafetyDialogProps {
  /** The alerts the server evaluated, CRITICAL first. */
  readonly alerts: readonly PrescriptionSafetyAlertDto[];
  readonly message: string;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (justification: string) => void;
}

/**
 * Shown when the server refuses a prescription with `PRESCRIPTION_SAFETY_ACK_REQUIRED`:
 * lists the server's current alerts and collects the clinical justification that
 * overrides the CRITICAL ones. WARNING alerts are listed for context only.
 */
export function PrescriptionSafetyDialog({
  alerts,
  message,
  busy,
  onCancel,
  onConfirm,
}: PrescriptionSafetyDialogProps) {
  const titleId = useId();
  const fieldId = useId();
  const errorId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [justification, setJustification] = useState("");
  const [showError, setShowError] = useState(false);
  const isValid = justification.trim().length >= JUSTIFICATION_MIN_LENGTH;

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    // Portaled out of the documents form, but React still bubbles submit to that form.
    event.stopPropagation();
    if (!isValid) {
      setShowError(true);
      fieldRef.current?.focus();
      return;
    }
    onConfirm(justification.trim());
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={onCancel}
      busy={busy}
      className="max-w-lg rounded-2xl border-danger-200 p-5"
    >
      <form method="post" noValidate onSubmit={handleSubmit} className="space-y-3">
        <h2 id={titleId} className="text-sm font-bold text-danger-900">
          Alertas críticos de segurança
        </h2>
        <p className="text-xs text-neutral-900">{message}</p>
        <div className="space-y-2">
          {alerts.map((alert) => (
            <SafetyAlertCard key={alert.id} alert={alert} />
          ))}
        </div>
        <div className="space-y-1">
          <label htmlFor={fieldId} className="block text-xs font-semibold text-neutral-900">
            Justificativa clínica
          </label>
          <textarea
            ref={fieldRef}
            id={fieldId}
            data-autofocus
            required
            minLength={JUSTIFICATION_MIN_LENGTH}
            maxLength={JUSTIFICATION_MAX_LENGTH}
            rows={3}
            value={justification}
            aria-invalid={showError && !isValid}
            aria-describedby={showError && !isValid ? errorId : undefined}
            onChange={(event) => {
              setJustification(event.target.value);
            }}
            className="block w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20 aria-invalid:border-danger-600"
          />
          {showError && !isValid && (
            <p id={errorId} className="text-xs font-semibold text-danger-700">
              {JUSTIFICATION_REQUIRED_MESSAGE}
            </p>
          )}
          <p className="text-xs text-neutral-600">
            Fica registrada no documento, sem ser impressa na receita.
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-dialog-dismiss
            disabled={busy}
            onClick={onCancel}
            className="min-h-9 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-700"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-9 rounded-lg bg-danger-700 px-3 text-xs font-semibold text-white disabled:opacity-55"
          >
            {busy ? "Emitindo..." : "Emitir com justificativa"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
