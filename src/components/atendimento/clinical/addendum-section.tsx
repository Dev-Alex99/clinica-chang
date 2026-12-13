"use client";

import { Form } from "@/components/ui/form";
import { useState } from "react";
import type { FormEvent } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { useUnsavedWorkGuard } from "@/lib/client/use-unsaved-work-guard";
import type { ClinicalRecordDto } from "./api-schemas";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import { RequiredMark } from "@/components/ui/field";

interface SignedRecordBannerProps {
  readonly record: ClinicalRecordDto;
}

/** States who signed the prontuário and that it can no longer be edited. */
export function SignedRecordBanner({ record }: SignedRecordBannerProps) {
  return (
    <div className="rounded-lg border border-success-300 bg-success-50 px-4 py-3 text-success-950">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex rounded-full bg-success-700 px-2 py-0.5 text-xs font-bold text-white">
          Assinado
        </span>
        <span className="text-sm font-bold">Prontuário Assinado</span>
      </div>
      <p className="mt-1 text-xs text-success-900">
        Assinado por <strong>{record.professional.fullName}</strong> (
        {record.professional.councilType} {record.professional.councilNumber}/
        {record.professional.councilUf}) em{" "}
        {formatDateTimeBahia(record.signedAt).replace(", ", " às ")}. Alterações diretas estão
        bloqueadas; registre complementações na seção de Adendos abaixo.
      </p>
    </div>
  );
}

interface AddendumSectionProps {
  /** A signed prontuário. */
  readonly record: ClinicalRecordDto;
  /** Replaces the workspace's messages; `null` clears one. */
  readonly onFeedback: (error: string | null, success: string | null) => void;
  /** Reloads the prontuário so the new addendum is listed. */
  readonly onAdded: () => Promise<void>;
}

/** The addendums of a signed prontuário, and the form to append one. */
export function AddendumSection({ record, onFeedback, onAdded }: AddendumSectionProps) {
  const [reason, setReason] = useState("");
  const [content, setContent] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  // An addendum being written is never saved automatically: leaving asks first.
  useUnsavedWorkGuard(reason.trim().length > 0 || content.trim().length > 0);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedReason = reason.trim();
    const trimmedContent = content.trim();
    if (trimmedReason.length < 3 || trimmedContent.length < 3) {
      onFeedback("Informe o motivo e o conteúdo do adendo (mínimo 3 caracteres).", null);
      return;
    }

    setIsSubmitting(true);
    onFeedback(null, null);
    try {
      const response = await apiFetch(`/api/v1/clinical-records/${record.id}/addendums`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmedReason, content: trimmedContent }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onFeedback(extractApiErrorMessage(json, "Não foi possível registrar o adendo."), null);
        return;
      }

      setReason("");
      setContent("");
      onFeedback(null, "Adendo registrado e vinculado ao prontuário assinado.");
      await onAdded();
    } catch {
      onFeedback("Erro de comunicação ao registrar o adendo.", null);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4 shadow-2xs">
      <h3 className="text-sm font-bold text-neutral-900">
        Adendos ao Prontuário ({record.addendums.length})
      </h3>
      <p className="mt-0.5 text-xs text-neutral-900/70">
        Adendos são anexados de forma permanente com data, hora e identificação do profissional.
      </p>

      {record.addendums.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {record.addendums.map((addendum) => (
            <li
              key={addendum.id}
              className="rounded-lg border border-warning-200 bg-warning-50/70 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-warning-950">
                  Motivo: {addendum.reason}
                </span>
                <span className="text-xs tabular-nums text-warning-900/75">
                  {formatDateTimeBahia(addendum.createdAt).replace(", ", " às ")}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-900">
                {addendum.content}
              </p>
              <p className="mt-1.5 text-xs text-warning-900/80">
                Registrado por {addendum.author.fullName} ({addendum.author.councilType}{" "}
                {addendum.author.councilNumber}/{addendum.author.councilUf}) em{" "}
                {formatDateTimeBahia(addendum.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Form
        onSubmit={handleSubmit}
        className="mt-3 space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3.5"
      >
        <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
          Adicionar Adendo
        </h4>

        <div>
          <label
            htmlFor="addendum-reason"
            className="mb-1 block text-xs font-semibold text-neutral-900"
          >
            Motivo do Adendo
            <RequiredMark />
          </label>
          <input
            id="addendum-reason"
            type="text"
            required
            minLength={3}
            maxLength={120}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            placeholder="Ex.: Resultado de exame laboratorial posterior, ajuste de conduta"
            className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-900"
          />
        </div>

        <div>
          <label
            htmlFor="addendum-content"
            className="mb-1 block text-xs font-semibold text-neutral-900"
          >
            Conteúdo do Adendo
            <RequiredMark />
          </label>
          <textarea
            id="addendum-content"
            rows={3}
            required
            minLength={3}
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
            }}
            placeholder="Descreva a informação complementar a ser anexada ao prontuário..."
            className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-md bg-primary-600 px-4 py-2 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60 lg:min-h-11"
          >
            {isSubmitting ? "Registrando Adendo..." : "Registrar Adendo"}
          </button>
        </div>
      </Form>
    </section>
  );
}
