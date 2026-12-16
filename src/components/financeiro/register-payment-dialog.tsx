"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import type { PaymentMethod } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  amountInputError,
  PAYMENT_METHOD_OPTIONS,
  createdPaymentResponseSchema,
  extractApiErrorMessage,
  readJson,
} from "./cashier-types";
import type { PatientSearchItem, PaymentRecord, ServicePrice } from "./cashier-types";
import { formatBrl, formatBrlInput, parseBrlToCents } from "./money-format";
import { PatientPicker } from "./patient-picker";

export interface RegisterPaymentDialogProps {
  /** The active prices, offered as one-click choices. */
  readonly prices: readonly ServicePrice[];
  /** A price chosen in the price table before opening ("Cobrar"). */
  readonly prefill: ServicePrice | null;
  readonly onClose: () => void;
  readonly onRegistered: (payment: PaymentRecord) => void;
}

function serviceError(value: string): string | undefined {
  return value.trim().length < 2 ? "Informe o serviço (mínimo 2 caracteres)." : undefined;
}

function amountError(value: string): string | undefined {
  return amountInputError(value, "150,00");
}

/** "Registrar pagamento": patient, service, amount and method; issues the receipt. */
export function RegisterPaymentDialog({
  prices,
  prefill,
  onClose,
  onRegistered,
}: RegisterPaymentDialogProps) {
  const [patient, setPatient] = useState<PatientSearchItem | null>(null);
  const [patientMissing, setPatientMissing] = useState(false);
  const [serviceName, setServiceName] = useState(prefill?.name ?? "");
  const [amountInput, setAmountInput] = useState(
    prefill === null ? "" : formatBrlInput(prefill.amountCents),
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("PIX");
  const [notes, setNotes] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // One payment per dialog: a retry after a lost answer replays it instead of charging twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);
    setPatientMissing(patient === null);
    const amountCents = parseBrlToCents(amountInput);
    if (patient === null || serviceError(serviceName) !== undefined || amountCents === null) {
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await apiFetch("/api/v1/finance/payments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey,
          patientId: patient.id,
          serviceName: serviceName.trim(),
          amountCents,
          paymentMethod,
          notes: notes.trim().length > 0 ? notes.trim() : null,
        }),
      });
      const payload = await readJson(response);
      const created = createdPaymentResponseSchema.safeParse(payload);
      if (!response.ok || !created.success) {
        setSubmitError(extractApiErrorMessage(payload, "Não foi possível registrar o pagamento."));
        return;
      }
      onRegistered(created.data.data);
    } catch {
      setSubmitError("Falha de conexão ao registrar o pagamento. Tente novamente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title="Registrar pagamento"
      description="O recibo em PDF fica disponível assim que o pagamento é registrado."
      onClose={onClose}
      busy={isSubmitting}
      size="lg"
      actions={
        <>
          <Button data-dialog-dismiss disabled={isSubmitting} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="register-payment-form"
            loading={isSubmitting}
          >
            Confirmar pagamento
          </Button>
        </>
      }
    >
      <form
        method="post"
        id="register-payment-form"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <PatientPicker
          selected={patient}
          missing={patientMissing && patient === null}
          onSelect={(next) => {
            setPatient(next);
            setPatientMissing(false);
          }}
        />

        {prices.length > 0 ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium text-neutral-800">Tabela de preços</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {prices.map((price) => {
                const isPicked =
                  serviceName.trim() === price.name &&
                  amountInput.trim() === formatBrlInput(price.amountCents);
                return (
                  <button
                    key={price.id}
                    type="button"
                    aria-pressed={isPicked}
                    onClick={() => {
                      setServiceName(price.name);
                      setAmountInput(formatBrlInput(price.amountCents));
                    }}
                    className="inline-flex min-h-9 items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 aria-pressed:border-primary-600 aria-pressed:bg-primary-50 aria-pressed:text-primary-800 pointer-coarse:min-h-11"
                  >
                    {price.name}
                    <span className="tabular-nums text-neutral-600">
                      {formatBrl(price.amountCents)}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Serviço" error={serviceError(serviceName)}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={serviceName}
                  onChange={(event) => {
                    setServiceName(event.target.value);
                  }}
                />
              )}
            </Field>
          </div>
          <Field label="Valor (R$)" error={amountError(amountInput)}>
            {(control) => (
              <input
                {...control}
                className={`${control.className} text-right tabular-nums`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amountInput}
                onChange={(event) => {
                  setAmountInput(event.target.value);
                }}
              />
            )}
          </Field>
        </div>

        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium text-neutral-800">Forma de pagamento</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {PAYMENT_METHOD_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-800 hover:bg-neutral-100 has-checked:border-primary-600 has-checked:bg-primary-50 has-checked:text-primary-800 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-600 pointer-coarse:min-h-11"
              >
                <input
                  type="radio"
                  name="payment-method"
                  value={option.value}
                  checked={paymentMethod === option.value}
                  onChange={() => {
                    setPaymentMethod(option.value);
                  }}
                  className="accent-primary-600"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <Field label="Observações (opcional)">
          {(control) => (
            <textarea
              {...control}
              rows={2}
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value);
              }}
            />
          )}
        </Field>

        {submitError === null ? null : <InlineAlert tone="error">{submitError}</InlineAlert>}
      </form>
    </DialogFrame>
  );
}
