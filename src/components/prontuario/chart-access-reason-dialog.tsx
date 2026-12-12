"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { AlertCircleIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  CHART_ACCESS_NOTE_MAX_LENGTH,
  CHART_ACCESS_REASON_LABELS,
  CHART_ACCESS_REASONS,
} from "@/lib/clinical/chart-access-reasons";
import type { ChartAccessReason } from "@/lib/clinical/chart-access-reasons";

const REASON_REQUIRED_MESSAGE = "Selecione o motivo do acesso.";
const NOTE_REQUIRED_MESSAGE = "Descreva o motivo do acesso.";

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
 * is audited and opens the chart until the end of the clinic day. Errors appear only after the
 * professional tries to open the chart (spec 05, D2: validate after interaction).
 */
export function ChartAccessReasonDialog({
  patientId,
  onGranted,
  onCancel,
}: ChartAccessReasonDialogProps) {
  const formId = useId();
  const reasonErrorId = useId();
  const [reason, setReason] = useState<ChartAccessReason | null>(null);
  const [note, setNote] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showReasonError = attempted && reason === null;
  const noteError = reason === "OTHER" && note.trim().length === 0 ? NOTE_REQUIRED_MESSAGE : "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setAttempted(true);
    if (reason === null || noteError.length > 0) {
      return;
    }
    setIsSubmitting(true);
    setServerError(null);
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
      setServerError(apiErrorMessage(body) ?? "Não foi possível registrar o motivo do acesso.");
    } catch {
      setServerError("Erro de comunicação ao registrar o motivo do acesso.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title="Motivo do acesso ao prontuário"
      description="Você não tem atendimento com este paciente hoje. O motivo fica registrado na auditoria e vale até o fim do dia."
      onClose={onCancel}
      busy={isSubmitting}
      actions={
        <>
          <Button onClick={onCancel} disabled={isSubmitting}>
            Voltar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isSubmitting}>
            Abrir prontuário
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="flex flex-col gap-4"
      >
        <fieldset aria-describedby={showReasonError ? reasonErrorId : undefined}>
          <legend className="text-sm font-medium text-neutral-800">Motivo</legend>
          <div className="mt-1 flex flex-col">
            {CHART_ACCESS_REASONS.map((code, index) => (
              <label
                key={code}
                className="flex min-h-10 items-center gap-2.5 text-sm text-neutral-900 pointer-coarse:min-h-11"
              >
                <input
                  type="radio"
                  name="chart-access-reason"
                  value={code}
                  checked={reason === code}
                  onChange={() => setReason(code)}
                  className="h-4 w-4 shrink-0 accent-primary-600"
                  {...(index === 0 ? { "data-autofocus": true } : {})}
                />
                {CHART_ACCESS_REASON_LABELS[code]}
              </label>
            ))}
          </div>
          {showReasonError && (
            <p id={reasonErrorId} className="mt-1 flex items-start gap-1 text-sm text-danger-text">
              <span className="mt-0.5">
                <AlertCircleIcon size="sm" />
              </span>
              {REASON_REQUIRED_MESSAGE}
            </p>
          )}
        </fieldset>
        <Field
          label={reason === "OTHER" ? "Descrição do motivo" : "Observação (opcional)"}
          error={noteError}
        >
          {(control) => (
            <textarea
              {...control}
              value={note}
              maxLength={CHART_ACCESS_NOTE_MAX_LENGTH}
              required={reason === "OTHER"}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
            />
          )}
        </Field>
        {serverError !== null && <InlineAlert tone="error">{serverError}</InlineAlert>}
      </form>
    </DialogFrame>
  );
}
