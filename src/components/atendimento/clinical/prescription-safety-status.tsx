"use client";

import { SafetyAlertCard } from "./prescription-safety-dialog";
import type { PrescriptionSafetyAlertDto } from "./api-schemas";

export type SafetyContextStatus = "loading" | "ready" | "failed";

interface PrescriptionSafetyStatusProps {
  readonly alerts: readonly PrescriptionSafetyAlertDto[];
  readonly status: SafetyContextStatus;
  readonly unverifiedAcknowledged: boolean;
  readonly onUnverifiedAcknowledgedChange: (acknowledged: boolean) => void;
  readonly onRetry: () => void;
}

/** Live allergy, cross-reactivity and interaction alerts, or why they could not be checked. */
export function PrescriptionSafetyStatus({
  alerts,
  status,
  unverifiedAcknowledged,
  onUnverifiedAcknowledgedChange,
  onRetry,
}: PrescriptionSafetyStatusProps) {
  return (
    <>
      {alerts.length > 0 && (
        <div role="alert" aria-live="polite" className="space-y-2">
          {alerts.map((alert) => (
            <SafetyAlertCard key={alert.id} alert={alert} />
          ))}
        </div>
      )}

      {status === "loading" && (
        <p role="status" className="text-xs font-semibold text-neutral-600">
          Verificando alergias e medicações...
        </p>
      )}

      {status === "failed" && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-danger-400 bg-danger-50 px-3 py-2 text-xs text-danger-950"
        >
          <p className="font-bold">
            Segurança NÃO verificada: falha ao carregar alergias e medicações.
          </p>
          <label className="flex cursor-pointer items-start gap-2 font-semibold">
            <input
              type="checkbox"
              checked={unverifiedAcknowledged}
              onChange={(event) => {
                onUnverifiedAcknowledgedChange(event.target.checked);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-danger-700"
            />
            <span>Ciente: prescrever sem verificação automática, sob minha responsabilidade</span>
          </label>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-8 rounded-lg border border-danger-400 bg-white px-3 font-semibold"
          >
            Verificar novamente
          </button>
        </div>
      )}
    </>
  );
}
