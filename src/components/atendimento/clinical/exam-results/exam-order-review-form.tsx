"use client";

import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import { DateField } from "@/components/ui/date-field";
import { Form } from "@/components/ui/form";
import { useConfirm } from "@/components/ui/use-confirm";
import type { ExamResultClassification } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";
import { uploadAttachment } from "../attachment-upload";
import { extractApiErrorMessage } from "../types";
import {
  buildCriticalAckConfirmRequest,
  criticalAckRequiredSchema,
} from "./critical-acknowledgment";
import { CLASSIFICATION_OPTIONS } from "./exam-order-dto";
import type { ExamOrderDto } from "./exam-order-dto";

export interface ExamOrderReviewFormProps {
  readonly order: ExamOrderDto;
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId?: string | null;
  readonly onSaved: () => void | Promise<void>;
  readonly onCancel: () => void;
  readonly onError?: (message: string | null) => void;
}

/**
 * Inline form for recording/editing an exam order's clinical review ("Lançar Resultado" /
 * "Editar Resultado"). Requires explicit confirmation before saving when the order has active
 * critical lab values (T-LAB-6).
 */
export function ExamOrderReviewForm({
  order,
  patientId,
  encounterId,
  clinicalRecordId = null,
  onSaved,
  onCancel,
  onError,
}: ExamOrderReviewFormProps) {
  const [resultDate, setResultDate] = useState<string>(
    () => order.resultDate ?? getTodayBahiaDateString(),
  );
  const [resultClassification, setResultClassification] = useState<ExamResultClassification | null>(
    () => order.resultClassification ?? "NORMAL",
  );
  const [resultSummary, setResultSummary] = useState<string>(() => order.resultSummary ?? "");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  function confirmCriticalAcknowledgment(): Promise<boolean> {
    return confirm(buildCriticalAckConfirmRequest(`O resultado de ${order.examName}`));
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    setSelectedFile(event.target.files?.[0] ?? null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    let acknowledged = false;
    if (order.hasCriticalValues) {
      const confirmed = await confirmCriticalAcknowledgment();
      if (!confirmed) {
        return;
      }
      acknowledged = true;
    }

    setIsSaving(true);
    onError?.(null);

    try {
      let uploadedAttachmentId: string | undefined;

      if (selectedFile !== null) {
        const upload = await uploadAttachment(
          {
            file: selectedFile,
            patientId,
            encounterId,
            clinicalRecordId,
            category: "EXTERNAL_EXAM",
          },
          "Não foi possível enviar o arquivo do resultado.",
        );
        if (!upload.ok) {
          onError?.(upload.message);
          return;
        }
        uploadedAttachmentId = upload.attachmentId ?? undefined;
      }

      const sendReviewPatch = (acknowledgeCriticalValues: boolean) => {
        const patchBody: {
          status: "REVIEWED";
          resultDate: string | null;
          resultClassification: ExamResultClassification | null;
          resultSummary: string | null;
          resultAttachmentId?: string;
          acknowledgeCriticalValues?: true;
        } = {
          status: "REVIEWED",
          resultDate: resultDate.trim().length > 0 ? resultDate.trim() : null,
          resultClassification,
          resultSummary: resultSummary.trim().length > 0 ? resultSummary.trim() : null,
        };

        if (uploadedAttachmentId !== undefined) {
          patchBody.resultAttachmentId = uploadedAttachmentId;
        }
        if (acknowledgeCriticalValues) {
          patchBody.acknowledgeCriticalValues = true;
        }

        return apiFetch(`/api/v1/exam-orders/${order.id}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patchBody),
        });
      };

      let response = await sendReviewPatch(acknowledged);
      let json: unknown = await response.json().catch(() => null);

      if (
        response.status === 422 &&
        !acknowledged &&
        criticalAckRequiredSchema.safeParse(json).success
      ) {
        const confirmed = await confirmCriticalAcknowledgment();
        if (!confirmed) {
          return;
        }
        response = await sendReviewPatch(true);
        json = await response.json().catch(() => null);
      }

      if (!response.ok) {
        onError?.(extractApiErrorMessage(json, "Não foi possível salvar o resultado do exame."));
        return;
      }

      setSelectedFile(null);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
      await onSaved();
    } catch {
      onError?.("Erro de comunicação ao salvar resultado do exame.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <Form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-2.5 space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`exam-result-date-${order.id}`}
              className="mb-0.5 block text-sm font-medium text-neutral-800"
            >
              Data do resultado
            </label>
            <DateField
              id={`exam-result-date-${order.id}`}
              value={resultDate}
              onValueChange={setResultDate}
              className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div>
            <span className="mb-0.5 block text-sm font-medium text-neutral-800">Classificação</span>
            <div className="flex flex-wrap gap-1">
              {CLASSIFICATION_OPTIONS.map((option) => {
                const isSelected = resultClassification === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      setResultClassification(option.value);
                    }}
                    className={`rounded-lg border px-2 py-1 text-xs font-semibold transition-colors ${
                      isSelected
                        ? option.activeClasses
                        : "border-neutral-200 bg-white text-neutral-900 hover:bg-primary-50"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <label
            htmlFor={`exam-result-summary-${order.id}`}
            className="mb-0.5 block text-sm font-medium text-neutral-800"
          >
            Resumo / Valores
          </label>
          <textarea
            id={`exam-result-summary-${order.id}`}
            rows={2}
            maxLength={4000}
            value={resultSummary}
            onChange={(event) => {
              setResultSummary(event.target.value);
            }}
            placeholder="Ex.: Hb 13,4 g/dL, Leuco 6.800, Plaq 240.000; TSH 2,1 mUI/L..."
            className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div>
          <label
            htmlFor={`exam-result-file-${order.id}`}
            className="mb-0.5 block text-sm font-medium text-neutral-800"
          >
            Anexar laudo / PDF (opcional)
          </label>
          <input
            ref={fileInputRef}
            id={`exam-result-file-${order.id}`}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="block w-full text-xs text-neutral-900 file:mr-2 file:rounded-md file:border file:border-primary-300 file:bg-white file:px-2 file:py-1 file:text-xs file:font-semibold file:text-primary-700 hover:file:bg-primary-50"
          />
          {selectedFile !== null && (
            <p className="mt-0.5 truncate text-xs text-primary-700">
              Selecionado: {selectedFile.name}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded-lg bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {isSaving ? "Salvando..." : "Salvar Resultado"}
          </button>
        </div>
      </Form>
      {confirmDialog}
    </>
  );
}
