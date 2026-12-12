"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage, readJson } from "./cashier-types";
import type { ServicePrice } from "./cashier-types";
import { formatBrlInput, parseBrlToCents } from "./money-format";

export interface PriceEditorDialogProps {
  /** The price to edit, or `null` for a new service. */
  readonly price: ServicePrice | null;
  readonly onClose: () => void;
  readonly onSaved: (name: string, isNew: boolean) => void;
}

function nameError(value: string): string | undefined {
  return value.trim().length < 2 ? "Informe o nome do serviço (mínimo 2 caracteres)." : undefined;
}

function amountError(value: string): string | undefined {
  return parseBrlToCents(value) === null
    ? "Informe um valor válido em reais (ex.: 180,00)."
    : undefined;
}

/** ADMIN: add a service to the price table, or change one's name, price or availability. */
export function PriceEditorDialog({ price, onClose, onSaved }: PriceEditorDialogProps) {
  const [name, setName] = useState(price?.name ?? "");
  const [amountInput, setAmountInput] = useState(
    price === null ? "" : formatBrlInput(price.amountCents),
  );
  const [isActive, setIsActive] = useState(price?.isActive ?? true);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);
    const amountCents = parseBrlToCents(amountInput);
    if (nameError(name) !== undefined || amountCents === null) return;

    setIsSubmitting(true);
    try {
      const response = await apiFetch("/api/v1/finance/prices", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(price === null ? {} : { id: price.id }),
          name: name.trim(),
          amountCents,
          isActive,
        }),
      });
      if (!response.ok) {
        const payload = await readJson(response);
        setSubmitError(extractApiErrorMessage(payload, "Não foi possível salvar o serviço."));
        return;
      }
      onSaved(name.trim(), price === null);
    } catch {
      setSubmitError("Falha de conexão ao salvar o serviço. Tente novamente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title={price === null ? "Novo serviço" : "Editar serviço"}
      onClose={onClose}
      busy={isSubmitting}
      dismissOnBackdrop
      size="sm"
      actions={
        <>
          <Button data-dialog-dismiss disabled={isSubmitting} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" form="price-editor-form" loading={isSubmitting}>
            Salvar serviço
          </Button>
        </>
      }
    >
      <form
        id="price-editor-form"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-4"
      >
        <Field label="Nome do serviço" error={nameError(name)}>
          {(control) => (
            <input
              {...control}
              data-autofocus
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          )}
        </Field>
        <Field label="Valor padrão (R$)" error={amountError(amountInput)}>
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
        {price === null ? null : (
          <label className="flex items-center gap-2 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => {
                setIsActive(event.target.checked);
              }}
              className="h-4 w-4 accent-primary-600"
            />
            Disponível para cobrança no caixa
          </label>
        )}
        {submitError === null ? null : <InlineAlert tone="error">{submitError}</InlineAlert>}
      </form>
    </DialogFrame>
  );
}
