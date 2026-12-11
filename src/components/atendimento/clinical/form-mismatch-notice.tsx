"use client";

import { useId, useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { MEDICAL_FORM_KEY_LABELS } from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { formConversionResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalRecordDto } from "./api-schemas";
import { extractApiErrorMessage } from "./types";

interface FormMismatchNoticeProps {
  readonly recordId: string;
  readonly formKey: MedicalFormKey;
  /** The server's pt-BR refusal of the save. */
  readonly message: string;
  /** `preservedText` is the old form's content, already appended to the saved Objetivo. */
  readonly onConverted: (record: ClinicalRecordDto, preservedText: string | null) => void;
}

/**
 * Shown when the server refuses to save a draft whose structured form is not the one of its
 * encounter's specialty. The structured fields are only replaced after an explicit, audited
 * confirmation, and their content moves to the Objetivo as text; the SOAP text on screen is kept.
 */
export function FormMismatchNotice({
  recordId,
  formKey,
  message,
  onConverted,
}: FormMismatchNoticeProps) {
  const titleId = useId();
  const [isConfirming, setIsConfirming] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const convertLabel = `Converter para o formulário de ${MEDICAL_FORM_KEY_LABELS[formKey]}`;

  async function convert(): Promise<void> {
    setIsConfirming(false);
    setIsConverting(true);
    setConversionError(null);
    try {
      const response = await apiFetch(`/api/v1/clinical-records/${recordId}/convert-form`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setConversionError(
          extractApiErrorMessage(json, "Não foi possível converter o formulário."),
        );
        return;
      }
      const parsed = formConversionResponseSchema.safeParse(json);
      if (!parsed.success) {
        setConversionError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      onConverted(parsed.data.data, parsed.data.preservedText);
    } catch {
      setConversionError("Erro de comunicação ao converter o formulário clínico.");
    } finally {
      setIsConverting(false);
    }
  }

  return (
    <div
      role="alert"
      aria-labelledby={titleId}
      className="rounded-2xl border border-warning-300 bg-warning-50 px-4 py-3 text-sm text-warning-950"
    >
      <p id={titleId} className="font-bold">
        Formulário clínico incompatível
      </p>
      <p className="mt-1">{message}</p>
      <p className="mt-1 text-xs">
        Este rascunho foi salvo em outro formulário. O texto SOAP continua na tela e será salvo
        depois da conversão.
      </p>
      {conversionError !== null && (
        <p className="mt-1 text-xs font-semibold text-danger-800">{conversionError}</p>
      )}
      <button
        type="button"
        disabled={isConverting}
        onClick={() => {
          setIsConfirming(true);
        }}
        className="mt-2 min-h-10 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
      >
        {isConverting ? "Convertendo..." : convertLabel}
      </button>
      {isConfirming && (
        <ConfirmDialog
          title={`${convertLabel}?`}
          message="Os campos preenchidos do formulário atual serão copiados como texto para o campo Objetivo, identificados como dados convertidos, e o formulário será substituído. O texto SOAP e os códigos CID-10/CIAP-2 são mantidos. A conversão fica registrada na auditoria."
          confirmLabel="Converter"
          onConfirm={() => {
            void convert();
          }}
          onCancel={() => {
            setIsConfirming(false);
          }}
        />
      )}
    </div>
  );
}
