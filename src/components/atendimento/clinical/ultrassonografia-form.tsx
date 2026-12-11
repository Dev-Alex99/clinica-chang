"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { SpecialtyPayload, UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { attachmentListResponseSchema } from "./api-schemas";
import { GestationalAgeCalculator } from "./clinical-calculators";
import { extractApiErrorMessage, formatDateTimeBahia, formatFileSize } from "./types";
import type { AttachmentDto } from "./types";
import { VoiceDictationButton } from "./voice-dictation-button";
import { applyUltrasoundTemplate, hasWrittenFindings, ULTRASOUND_TEMPLATES } from "./ultrasound-templates";
import type { UltrasoundTemplate } from "./ultrasound-templates";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { appendDictatedText } from "./text-append";

interface UltrassonografiaFormProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly payload: UltrassonografiaPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

/** The Ultrassonografia v1 specialty form: templates, findings by region, conclusion and images. */
export function UltrassonografiaForm({
  patientId,
  encounterId,
  clinicalRecordId,
  payload,
  disabled,
  onChange,
}: UltrassonografiaFormProps) {
  const [regionInput, setRegionInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [attachments, setAttachments] = useState<readonly AttachmentDto[]>([]);
  const [isLoadingAttachments, setIsLoadingAttachments] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<UltrasoundTemplate | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAttachments = useCallback(async (): Promise<void> => {
    setIsLoadingAttachments(true);
    try {
      const response = await apiFetch(
        `/api/v1/attachments?encounterId=${encodeURIComponent(encounterId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const parsed = attachmentListResponseSchema.safeParse(await response.json().catch(() => null));
      if (parsed.success) {
        setAttachments(parsed.data.data);
      }
    } catch {
      // Non-blocking attachment load
    } finally {
      setIsLoadingAttachments(false);
    }
  }, [encounterId]);

  useEffect(() => {
    void loadAttachments();
  }, [loadAttachments]);

  function requestTemplate(template: UltrasoundTemplate): void {
    if (disabled) {
      return;
    }
    if (hasWrittenFindings(payload)) {
      setPendingTemplate(template);
      return;
    }
    onChange(applyUltrasoundTemplate(payload, template));
  }

  function handleAddFinding(): void {
    const region = regionInput.trim();
    const description = descriptionInput.trim();
    if (region.length === 0 || description.length === 0) {
      return;
    }
    onChange({
      ...payload,
      findingsByRegion: [...payload.findingsByRegion, { region, description }],
    });
    setRegionInput("");
    setDescriptionInput("");
  }

  function handleUpdateFinding(index: number, field: "region" | "description", value: string): void {
    onChange({
      ...payload,
      findingsByRegion: payload.findingsByRegion.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    });
  }

  function handleRemoveFinding(index: number): void {
    onChange({
      ...payload,
      findingsByRegion: payload.findingsByRegion.filter((_, idx) => idx !== index),
    });
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("patientId", patientId);
      formData.append("encounterId", encounterId);
      if (clinicalRecordId !== null) {
        formData.append("clinicalRecordId", clinicalRecordId);
      }
      formData.append("category", "ULTRASOUND_IMAGE");

      const response = await apiFetch("/api/v1/attachments", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setUploadError(extractApiErrorMessage(json, "Não foi possível enviar o anexo."));
        return;
      }
      await loadAttachments();
    } catch {
      setUploadError("Erro de comunicação ao enviar imagem de ultrassonografia.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
    }
  }

  return (
    <div className="space-y-5">
      {/* Quick anatomical templates */}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/60 px-3.5 py-2.5">
          <span className="text-xs font-bold text-[#263547]">Modelos rápidos:</span>
          {ULTRASOUND_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => {
                requestTemplate(tpl);
              }}
              className="rounded-lg border border-[#9ED8DF] bg-white px-3 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#263547] hover:text-white"
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}
      {pendingTemplate !== null && (
        <ConfirmDialog
          title="Substituir os achados atuais pelo modelo?"
          message={`Os achados e a conclusão já escritos serão trocados pelo modelo "${pendingTemplate.label}".`}
          confirmLabel="Substituir"
          onConfirm={() => {
            onChange(applyUltrasoundTemplate(payload, pendingTemplate));
            setPendingTemplate(null);
          }}
          onCancel={() => {
            setPendingTemplate(null);
          }}
        />
      )}

      {/* Exam metadata */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Tipo de Exame *
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.examType}
            onChange={(event) => {
              onChange({ ...payload, examType: event.target.value });
            }}
            placeholder="Ex.: Ultrassonografia de Abdome Total"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Equipamento
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.equipment ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                equipment: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: GE Logiq P9"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Sonda / Transdutor
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.probe ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                probe: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: Convexo 3,5 MHz"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Indicação Clínica
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.clinicalIndication ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                clinicalIndication: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: Dor em hipocôndrio direito / avaliação de rotina"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <GestationalAgeCalculator
            disabled={disabled}
            onInsert={(summary) => {
              const existing = (payload.clinicalIndication ?? "").trim();
              const nextIndication =
                existing.length > 0 ? `${existing} · ${summary}` : summary;
              onChange({
                ...payload,
                clinicalIndication: nextIndication,
              });
            }}
          />
        </div>
      </div>

      {/* Findings by region */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Achados por Região Anatômica
        </h4>

        <div className="space-y-2.5">
          {payload.findingsByRegion.map((item, index) => (
            <div
              key={`finding-${index}`}
              className="grid gap-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/60 p-3 sm:grid-cols-12"
            >
              <input
                type="text"
                disabled={disabled}
                value={item.region}
                onChange={(event) => {
                  handleUpdateFinding(index, "region", event.target.value);
                }}
                placeholder="Região"
                className="rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#263547] disabled:bg-slate-50 sm:col-span-3"
              />
              <div className="space-y-1 sm:col-span-8">
                <textarea
                  rows={2}
                  disabled={disabled}
                  value={item.description}
                  onChange={(event) => {
                    handleUpdateFinding(index, "description", event.target.value);
                  }}
                  placeholder="Descrição dos achados..."
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] disabled:bg-slate-50"
                />
                {!disabled && (
                  <div className="flex justify-end">
                    <VoiceDictationButton
                      ariaLabel={`Ditar achado da região ${item.region || index + 1}`}
                      onTranscript={(chunk) => {
                        handleUpdateFinding(
                          index,
                          "description",
                          appendDictatedText(item.description, chunk),
                        );
                      }}
                    />
                  </div>
                )}
              </div>
              {!disabled && (
                <div className="flex items-start justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => {
                      handleRemoveFinding(index);
                    }}
                    className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    Remover
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {!disabled && (
          <div className="mt-2.5 grid gap-2 rounded-xl border border-dashed border-[#9ED8DF] bg-white p-3 sm:grid-cols-12">
            <input
              type="text"
              value={regionInput}
              onChange={(event) => {
                setRegionInput(event.target.value);
              }}
              placeholder="Nova região (ex.: Fígado)"
              className="rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs text-[#263547] sm:col-span-3"
            />
            <div className="flex items-center gap-1.5 sm:col-span-7">
              <input
                type="text"
                value={descriptionInput}
                onChange={(event) => {
                  setDescriptionInput(event.target.value);
                }}
                placeholder="Descrição do achado anatômico"
                className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs text-[#263547]"
              />
              <VoiceDictationButton
                ariaLabel="Ditar descrição do novo achado"
                onTranscript={(chunk) => {
                  setDescriptionInput((prev) => appendDictatedText(prev, chunk));
                }}
              />
            </div>
            <button
              type="button"
              onClick={handleAddFinding}
              className="rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#17626A] sm:col-span-2"
            >
              + Achado
            </button>
          </div>
        )}
      </div>

      {/* Conclusion and Recommendations */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-[#263547]">
              Conclusão / Impressão Diagnóstica
            </label>
            {!disabled && (
              <VoiceDictationButton
                ariaLabel="Ditar conclusão do laudo"
                onTranscript={(chunk) => {
                  onChange({
                    ...payload,
                    conclusion: appendDictatedText(payload.conclusion, chunk),
                  });
                }}
              />
            )}
          </div>
          <textarea
            rows={3}
            disabled={disabled}
            value={payload.conclusion ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                conclusion: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Conclusão do laudo ultrassonográfico..."
            className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-[#263547]">
              Recomendações
            </label>
            {!disabled && (
              <VoiceDictationButton
                ariaLabel="Ditar recomendações do laudo"
                onTranscript={(chunk) => {
                  onChange({
                    ...payload,
                    recommendations: appendDictatedText(payload.recommendations, chunk),
                  });
                }}
              />
            )}
          </div>
          <textarea
            rows={3}
            disabled={disabled}
            value={payload.recommendations ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                recommendations: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Correlação clínica, seguimento ou exames complementares..."
            className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>
      </div>

      {/* Ultrasound Attachments Uploader & Viewer */}
      <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
              Imagens e Anexos da Ultrassonografia
            </h4>
            <p className="text-xs text-[#263547]/70">
              Formatos aceitos: JPEG, PNG, WebP ou PDF (máx. 15 MB por arquivo).
            </p>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              disabled={isUploading}
              onChange={(event) => {
                void handleFileUpload(event);
              }}
              className="hidden"
              id="usg-attachment-upload"
            />
            <label
              htmlFor="usg-attachment-upload"
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] ${
                isUploading ? "pointer-events-none opacity-60" : ""
              }`}
            >
              {isUploading ? "Enviando..." : "+ Anexar Imagem / PDF"}
            </label>
          </div>
        </div>

        {uploadError !== null && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            {uploadError}
          </div>
        )}

        {isLoadingAttachments ? (
          <p className="mt-3 text-xs text-[#263547]/60">Carregando anexos...</p>
        ) : attachments.length === 0 ? (
          <p className="mt-3 text-xs text-[#263547]/60">
            Nenhum anexo enviado para este atendimento.
          </p>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {attachments.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#C3E7EC] bg-white px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#263547]">
                    {item.fileName}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatFileSize(item.sizeBytes)} • {formatDateTimeBahia(item.createdAt)}
                  </p>
                </div>
                <a
                  href={`/api/v1/attachments/${item.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1.5 text-xs font-semibold text-[#1E7A84] hover:bg-[#9ED8DF]/50 hover:text-[#263547]"
                >
                  Visualizar
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
