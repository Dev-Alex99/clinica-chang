"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import type {
  ExamOrderStatus,
  ExamResultClassification,
} from "@/db/schema/enums";
import { searchExams } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrExamCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import {
  extractApiErrorMessage,
  formatBirthDatePtBr,
  formatDateTimeBahia,
} from "./types";
import { apiFetch } from "@/lib/client/api-fetch";

interface ExamOrderAttachmentDto {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
}

interface ExamOrderDto {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly sourceDocumentId: string | null;
  readonly requestedByProfessionalId: string;
  readonly requestedByProfessionalName: string;
  readonly examName: string;
  readonly examCategory: string | null;
  readonly clinicalIndication: string | null;
  readonly status: ExamOrderStatus;
  readonly resultSummary: string | null;
  readonly resultClassification: ExamResultClassification | null;
  readonly resultDate: string | null;
  readonly resultAttachmentId: string | null;
  readonly resultAttachment: ExamOrderAttachmentDto | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface ExamsPanelProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId?: string | null;
  readonly refreshKey?: number;
  readonly canInsertToSoap?: boolean;
  readonly onInsertToSoap?: (formattedText: string) => void;
  readonly onCountChange?: (count: number) => void;
}

const CLASSIFICATION_OPTIONS: readonly {
  readonly value: ExamResultClassification;
  readonly label: string;
  readonly activeClasses: string;
  readonly badgeClasses: string;
}[] = [
  {
    value: "NORMAL",
    label: "Normal",
    activeClasses: "border-emerald-600 bg-emerald-600 text-white",
    badgeClasses: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  {
    value: "ABNORMAL",
    label: "Alterado",
    activeClasses: "border-amber-600 bg-amber-600 text-white",
    badgeClasses: "border-amber-300 bg-amber-50 text-amber-900",
  },
  {
    value: "INCONCLUSIVE",
    label: "Inconclusivo",
    activeClasses: "border-slate-600 bg-slate-600 text-white",
    badgeClasses: "border-slate-300 bg-slate-100 text-slate-700",
  },
];

const CLASSIFICATION_LABELS: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "Normal",
  ABNORMAL: "Alterado",
  INCONCLUSIVE: "Inconclusivo",
};

const CLASSIFICATION_BADGE_CLASSES: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "border-emerald-200 bg-emerald-50 text-emerald-800",
  ABNORMAL: "border-amber-300 bg-amber-50 text-amber-900",
  INCONCLUSIVE: "border-slate-300 bg-slate-100 text-slate-700",
};

function formatExamForSoap(exam: ExamOrderDto): string {
  const datePart =
    exam.resultDate !== null && exam.resultDate.trim().length > 0
      ? ` (${formatBirthDatePtBr(exam.resultDate)})`
      : "";
  const classificationPart =
    exam.resultClassification !== null
      ? ` — ${CLASSIFICATION_LABELS[exam.resultClassification]}`
      : "";
  const summaryPart =
    exam.resultSummary !== null && exam.resultSummary.trim().length > 0
      ? `: ${exam.resultSummary.trim()}`
      : "";

  return `Exame — ${exam.examName}${datePart}${classificationPart}${summaryPart}`;
}

export function ExamsPanel({
  patientId,
  encounterId,
  clinicalRecordId = null,
  refreshKey = 0,
  canInsertToSoap = true,
  onInsertToSoap,
  onCountChange,
}: ExamsPanelProps) {
  const [orders, setOrders] = useState<readonly ExamOrderDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Inline "+ Registrar Exame" form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newExamName, setNewExamName] = useState("");
  const [newExamCategory, setNewExamCategory] = useState<string | null>(null);
  const [newClinicalIndication, setNewClinicalIndication] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // Inline "Lançar Resultado" form state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [resultDate, setResultDate] = useState<string>(() => getTodayBahiaDateString());
  const [resultClassification, setResultClassification] =
    useState<ExamResultClassification | null>("NORMAL");
  const [resultSummary, setResultSummary] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSavingResult, setIsSavingResult] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Brief confirmation state after inserting into SOAP
  const [insertedOrderId, setInsertedOrderId] = useState<string | null>(null);
  const insertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const examSuggestions = useMemo(
    () => searchExams(newExamName, 12),
    [newExamName],
  );

  useEffect(() => {
    return () => {
      if (insertTimerRef.current !== null) {
        clearTimeout(insertTimerRef.current);
      }
    };
  }, []);

  const loadOrders = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(
        `/api/v1/exam-orders?patientId=${encodeURIComponent(patientId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar os exames do paciente."),
        );
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        const loaded = json.data as readonly ExamOrderDto[];
        setOrders(loaded);
        const visibleCount = loaded.filter((item) => item.status !== "CANCELLED").length;
        onCountChange?.(visibleCount);
      }
    } catch {
      setErrorMessage("Erro de comunicação ao carregar pedidos de exames.");
    } finally {
      setIsLoading(false);
    }
  }, [patientId, onCountChange]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders, refreshKey]);

  function openResultEditor(order: ExamOrderDto): void {
    setErrorMessage(null);
    setEditingOrderId(order.id);
    setResultDate(order.resultDate ?? getTodayBahiaDateString());
    setResultClassification(order.resultClassification ?? "NORMAL");
    setResultSummary(order.resultSummary ?? "");
    setSelectedFile(null);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = "";
    }
  }

  function closeResultEditor(): void {
    setEditingOrderId(null);
    setSelectedFile(null);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = "";
    }
  }

  async function handleCreateExamOrder(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedName = newExamName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage("Informe o nome do exame.");
      return;
    }

    setIsCreating(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch("/api/v1/exam-orders", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId,
          encounterId,
          examName: trimmedName,
          examCategory: newExamCategory,
          clinicalIndication:
            newClinicalIndication.trim().length > 0
              ? newClinicalIndication.trim()
              : null,
        }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível registrar o exame."),
        );
        return;
      }

      setNewExamName("");
      setNewExamCategory(null);
      setNewClinicalIndication("");
      setShowCreateForm(false);
      await loadOrders();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar exame.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleSaveResult(
    event: FormEvent<HTMLFormElement>,
    order: ExamOrderDto,
  ): Promise<void> {
    event.preventDefault();
    setIsSavingResult(true);
    setErrorMessage(null);

    try {
      let uploadedAttachmentId: string | undefined;

      if (selectedFile !== null) {
        const formData = new FormData();
        formData.append("file", selectedFile);
        formData.append("patientId", patientId);
        formData.append("encounterId", encounterId);
        if (clinicalRecordId !== null && clinicalRecordId.trim().length > 0) {
          formData.append("clinicalRecordId", clinicalRecordId);
        }
        formData.append("category", "EXTERNAL_EXAM");

        const uploadResponse = await apiFetch("/api/v1/attachments", {
          method: "POST",
          credentials: "same-origin",
          body: formData,
        });
        const uploadJson: unknown = await uploadResponse.json().catch(() => null);
        if (!uploadResponse.ok) {
          setErrorMessage(
            extractApiErrorMessage(
              uploadJson,
              "Não foi possível enviar o arquivo do resultado.",
            ),
          );
          return;
        }
        if (
          typeof uploadJson === "object" &&
          uploadJson !== null &&
          "data" in uploadJson &&
          typeof uploadJson.data === "object" &&
          uploadJson.data !== null &&
          "id" in uploadJson.data &&
          typeof uploadJson.data.id === "string"
        ) {
          uploadedAttachmentId = uploadJson.data.id;
        }
      }

      const patchBody: {
        status: "REVIEWED";
        resultDate: string | null;
        resultClassification: ExamResultClassification | null;
        resultSummary: string | null;
        resultAttachmentId?: string;
      } = {
        status: "REVIEWED",
        resultDate: resultDate.trim().length > 0 ? resultDate.trim() : null,
        resultClassification,
        resultSummary: resultSummary.trim().length > 0 ? resultSummary.trim() : null,
      };

      if (uploadedAttachmentId !== undefined) {
        patchBody.resultAttachmentId = uploadedAttachmentId;
      }

      const response = await apiFetch(`/api/v1/exam-orders/${order.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patchBody),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível salvar o resultado do exame."),
        );
        return;
      }

      closeResultEditor();
      await loadOrders();
    } catch {
      setErrorMessage("Erro de comunicação ao salvar resultado do exame.");
    } finally {
      setIsSavingResult(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
  }

  function handleInsertClick(order: ExamOrderDto): void {
    if (!canInsertToSoap || onInsertToSoap === undefined) {
      return;
    }
    onInsertToSoap(formatExamForSoap(order));
    setInsertedOrderId(order.id);
    if (insertTimerRef.current !== null) {
      clearTimeout(insertTimerRef.current);
    }
    insertTimerRef.current = setTimeout(() => {
      setInsertedOrderId(null);
    }, 2200);
  }

  const awaitingOrders = orders.filter(
    (order) => order.status === "RESULT_RECEIVED" || order.status === "PENDING",
  );
  // Show RESULT_RECEIVED (PDF attached by reception) first, then PENDING
  const sortedAwaitingOrders = [
    ...awaitingOrders.filter((order) => order.status === "RESULT_RECEIVED"),
    ...awaitingOrders.filter((order) => order.status === "PENDING"),
  ];
  const reviewedOrders = orders.filter((order) => order.status === "REVIEWED");

  function renderResultForm(order: ExamOrderDto) {
    return (
      <form
        onSubmit={(event) => {
          void handleSaveResult(event, order);
        }}
        className="mt-2.5 space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F8FCFD] p-2.5"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`exam-result-date-${order.id}`}
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Data do resultado
            </label>
            <input
              id={`exam-result-date-${order.id}`}
              type="date"
              value={resultDate}
              onChange={(event) => {
                setResultDate(event.target.value);
              }}
              className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div>
            <span className="mb-0.5 block text-[11px] font-semibold text-[#263547]">
              Classificação
            </span>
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
                    className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                      isSelected
                        ? option.activeClasses
                        : "border-[#C3E7EC] bg-white text-[#263547] hover:bg-[#E6F6F8]"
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
            className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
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
            className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
          />
        </div>

        <div>
          <label
            htmlFor={`exam-result-file-${order.id}`}
            className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
          >
            Anexar laudo / PDF (opcional)
          </label>
          <input
            ref={fileInputRef}
            id={`exam-result-file-${order.id}`}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="block w-full text-[11px] text-[#263547] file:mr-2 file:rounded-md file:border file:border-[#9ED8DF] file:bg-white file:px-2 file:py-1 file:text-[11px] file:font-semibold file:text-[#1E7A84] hover:file:bg-[#E6F6F8]"
          />
          {selectedFile !== null && (
            <p className="mt-0.5 truncate text-[11px] text-[#1E7A84]">
              Selecionado: {selectedFile.name}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={isSavingResult}
            onClick={closeResultEditor}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSavingResult}
            className="rounded-lg bg-[#1E7A84] px-3 py-1 text-xs font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
          >
            {isSavingResult ? "Salvando..." : "Salvar Resultado"}
          </button>
        </div>
      </form>
    );
  }

  function renderOrderCard(order: ExamOrderDto) {
    const isEditing = editingOrderId === order.id;
    const hasResult =
      order.status === "REVIEWED" ||
      order.resultSummary !== null ||
      order.resultClassification !== null ||
      order.resultAttachment !== null;
    const isInserted = insertedOrderId === order.id;

    return (
      <li
        key={order.id}
        className={`rounded-xl border p-2.5 transition-colors ${
          order.status === "RESULT_RECEIVED"
            ? "border-[#9ED8DF] bg-[#F4FAFB]"
            : order.status === "PENDING"
              ? "border-amber-200 bg-amber-50/40"
              : "border-[#E6F6F8] bg-white"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold leading-snug text-[#263547]">
              {order.examName}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#263547]/65">
              {order.examCategory !== null && (
                <span className="rounded bg-[#E6F6F8] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                  {order.examCategory}
                </span>
              )}
              <span className="tabular-nums">
                Solicitado em {formatDateTimeBahia(order.createdAt).split(",")[0]}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1">
            {order.status === "PENDING" && (
              <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                Aguardando Resultado
              </span>
            )}
            {order.status === "RESULT_RECEIVED" && (
              <span className="inline-flex items-center rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                PDF Anexado
              </span>
            )}
            {order.status === "REVIEWED" && order.resultClassification !== null && (
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${CLASSIFICATION_BADGE_CLASSES[order.resultClassification]}`}
              >
                {CLASSIFICATION_LABELS[order.resultClassification]}
              </span>
            )}
            {order.status === "REVIEWED" && order.resultClassification === null && (
              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                Revisado
              </span>
            )}
          </div>
        </div>

        {order.clinicalIndication !== null && (
          <p className="mt-1 text-[11px] text-[#263547]/70">
            Indicação: {order.clinicalIndication}
          </p>
        )}

        {order.resultDate !== null && (
          <p className="mt-1 text-[11px] font-medium tabular-nums text-[#263547]/75">
            Resultado em {formatBirthDatePtBr(order.resultDate)}
          </p>
        )}

        {order.resultSummary !== null && (
          <p className="mt-1 whitespace-pre-wrap rounded-lg border border-[#E6F6F8] bg-[#F8FCFD] px-2 py-1.5 text-xs text-[#263547]">
            {order.resultSummary}
          </p>
        )}

        {/* Action row */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {!isEditing && (
            <button
              type="button"
              onClick={() => {
                openResultEditor(order);
              }}
              className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                order.status === "REVIEWED"
                  ? "border border-[#C3E7EC] bg-white text-[#263547] hover:bg-[#F4FAFB]"
                  : "bg-[#1E7A84] text-white hover:bg-[#17626A]"
              }`}
            >
              {order.status === "REVIEWED" ? "Editar Resultado" : "Lançar Resultado"}
            </button>
          )}

          {hasResult && onInsertToSoap !== undefined && (
            <button
              type="button"
              disabled={!canInsertToSoap}
              title={
                canInsertToSoap
                  ? "Anexar resumo deste exame ao campo Objetivo (SOAP)"
                  : "Prontuário assinado (somente leitura)"
              }
              onClick={() => {
                handleInsertClick(order);
              }}
              className="rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#D5EFF3] hover:text-[#263547] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isInserted ? "Inserido no Objetivo" : "Inserir no Objetivo (SOAP)"}
            </button>
          )}

          {order.resultAttachment !== null && (
            <a
              href={`/api/v1/attachments/${order.resultAttachment.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#C3E7EC] bg-white px-2 py-1 text-[11px] font-semibold text-[#263547] transition-colors hover:bg-[#F4FAFB] hover:text-[#1E7A84]"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3 w-3 shrink-0"
              >
                <path d="M9.5 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5L9.5 2Z" />
                <path d="M9.5 2v3.5H13" />
              </svg>
              <span className="max-w-[140px] truncate">
                {order.resultAttachment.fileName}
              </span>
            </a>
          )}
        </div>

        {isEditing && renderResultForm(order)}
      </li>
    );
  }

  return (
    <div className="space-y-3 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold text-[#263547]">
            Exames e Resultados
          </h3>
          <p className="text-[11px] text-[#263547]/65">
            Pedidos pendentes, PDFs anexados e histórico revisado.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setShowCreateForm((prev) => !prev);
          }}
          className="shrink-0 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#D5EFF3] hover:text-[#263547]"
        >
          {showCreateForm ? "Fechar" : "+ Registrar Exame"}
        </button>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={(event) => {
            void handleCreateExamOrder(event);
          }}
          className="space-y-2 rounded-xl border border-[#C3E7EC] bg-[#F8FCFD] p-2.5"
        >
          <div>
            <label
              htmlFor="new-exam-name"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Nome do Exame *
            </label>
            <AutocompleteInput<BrExamCatalogItem>
              id="new-exam-name"
              required
              value={newExamName}
              onChange={(val) => {
                setNewExamName(val);
                if (val.trim().length === 0) {
                  setNewExamCategory(null);
                }
              }}
              items={examSuggestions}
              onSelect={(item) => {
                setNewExamName(item.name);
                setNewExamCategory(item.category);
              }}
              getSearchText={(item) => item.category}
              placeholder="Ex.: Hemograma Completo, TSH, USG Abdome..."
              ariaLabel="Nome do exame"
              emptyMessage="Exame fora do catálogo — você pode registrar com o texto digitado."
              className="!rounded-lg !border-[#C3E7EC] !px-2.5 !py-1.5 !pr-8 !text-xs !text-[#263547]"
              renderOption={(item) => (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[#263547]">
                    {item.name}
                  </span>
                  <span className="shrink-0 rounded bg-[#E6F6F8] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                    {item.category}
                  </span>
                </div>
              )}
            />
          </div>

          <div>
            <label
              htmlFor="new-exam-indication"
              className="mb-0.5 block text-[11px] font-semibold text-[#263547]"
            >
              Indicação clínica (opcional)
            </label>
            <input
              id="new-exam-indication"
              type="text"
              maxLength={2000}
              value={newClinicalIndication}
              onChange={(event) => {
                setNewClinicalIndication(event.target.value);
              }}
              placeholder="Ex.: Investigação de anemia, controle de rotina..."
              className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#263547] hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isCreating}
              className="rounded-lg bg-[#1E7A84] px-3 py-1 text-xs font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
            >
              {isCreating ? "Registrando..." : "Registrar"}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="py-4 text-center text-xs text-slate-500">
          Carregando exames do paciente...
        </p>
      ) : sortedAwaitingOrders.length === 0 && reviewedOrders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-[#F8FCFD] px-3 py-5 text-center">
          <p className="text-xs font-semibold text-[#263547]">
            Nenhum exame registrado para este paciente
          </p>
          <p className="mt-1 text-[11px] text-[#263547]/65">
            Exames solicitados na aba Documentos aparecem aqui automaticamente, ou clique em
            &ldquo;+ Registrar Exame&rdquo;.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Pending / Awaiting Review Section */}
          {sortedAwaitingOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                  Aguardando Avaliação ({sortedAwaitingOrders.length})
                </h4>
              </div>
              <ul className="space-y-2">
                {sortedAwaitingOrders.map((order) => renderOrderCard(order))}
              </ul>
            </div>
          )}

          {/* Reviewed Exams History Section */}
          {reviewedOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#263547]/70">
                  Histórico Revisado ({reviewedOrders.length})
                </h4>
              </div>
              <ul className="space-y-2">
                {reviewedOrders.map((order) => renderOrderCard(order))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
