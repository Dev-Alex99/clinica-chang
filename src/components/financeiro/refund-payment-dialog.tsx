"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage, readJson } from "./cashier-types";
import type { PaymentRecord } from "./cashier-types";
import { formatBrl } from "./money-format";

export interface RefundPaymentDialogProps {
  readonly payment: PaymentRecord;
  readonly onClose: () => void;
  readonly onRefunded: (payment: PaymentRecord) => void;
}

function reasonError(value: string): string | undefined {
  return value.trim().length < 3 ? "Informe o motivo (mínimo 3 caracteres)." : undefined;
}

/** The confirmation of "Estornar pagamento": asks why, then refunds the payment. */
export function RefundPaymentDialog({ payment, onClose, onRefunded }: RefundPaymentDialogProps) {
  const [reason, setReason] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);
    if (reasonError(reason) !== undefined) return;

    setIsSubmitting(true);
    try {
      const response = await apiFetch(
        `/api/v1/finance/payments/${encodeURIComponent(payment.id)}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: reason.trim() }),
        },
      );
      if (!response.ok) {
        const payload = await readJson(response);
        setSubmitError(extractApiErrorMessage(payload, "Não foi possível estornar o pagamento."));
        return;
      }
      onRefunded(payment);
    } catch {
      setSubmitError("Falha de conexão ao estornar o pagamento. Tente novamente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title="Estornar pagamento"
      description="O pagamento fica estornado no caixa do dia; o recibo continua disponível."
      onClose={onClose}
      busy={isSubmitting}
      size="sm"
      actions={
        <>
          <Button data-dialog-dismiss disabled={isSubmitting} onClick={onClose}>
            Voltar
          </Button>
          <Button variant="danger" type="submit" form="refund-payment-form" loading={isSubmitting}>
            Confirmar estorno
          </Button>
        </>
      }
    >
      <form
        method="post"
        id="refund-payment-form"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
          <dt className="text-neutral-600">Recibo</dt>
          <dd className="font-mono text-neutral-900">{payment.receiptNumber}</dd>
          <dt className="text-neutral-600">Paciente</dt>
          <dd className="text-neutral-900">{payment.patientDisplayName}</dd>
          <dt className="text-neutral-600">Serviço</dt>
          <dd className="text-neutral-900">{payment.serviceName}</dd>
          <dt className="text-neutral-600">Valor</dt>
          <dd className="font-semibold tabular-nums text-neutral-900">
            {formatBrl(payment.amountCents)}
          </dd>
        </dl>
        <Field label="Motivo do estorno" error={reasonError(reason)}>
          {(control) => (
            <textarea
              {...control}
              data-autofocus
              rows={3}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          )}
        </Field>
        {submitError === null ? null : <InlineAlert tone="error">{submitError}</InlineAlert>}
      </form>
    </DialogFrame>
  );
}
