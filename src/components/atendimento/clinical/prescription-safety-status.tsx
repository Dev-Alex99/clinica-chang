"use client";

import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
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
        <p role="status" className="text-sm text-neutral-700">
          Verificando alergias e medicações...
        </p>
      )}

      {status === "failed" && (
        <InlineAlert
          tone="error"
          title="Segurança NÃO verificada: falha ao carregar alergias e medicações."
        >
          <label className="mt-1 flex cursor-pointer items-start gap-2 font-medium">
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
          <div className="mt-2">
            <Button size="sm" variant="secondary" onClick={onRetry}>
              Verificar novamente
            </Button>
          </div>
        </InlineAlert>
      )}
    </>
  );
}
