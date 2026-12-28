"use client";

import { Form } from "@/components/ui/form";
import { ExamsPanelHeader } from "./exams-panel-header";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { CriticalBadge } from "@/components/shared/status-badge";
import { searchExams } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrExamCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { extractApiErrorMessage, formatBirthDatePtBr, formatDateTimeBahia } from "./types";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  CLASSIFICATION_BADGE_CLASSES,
  CLASSIFICATION_LABELS,
  examOrdersResponseSchema,
} from "./exam-results/exam-order-dto";
import type { ExamOrderDto } from "./exam-results/exam-order-dto";
import { ExamOrderReviewForm } from "./exam-results/exam-order-review-form";
import { ExamResultValuesEditor } from "./exam-results/exam-result-values-editor";
import { ExternalExamResultEditor } from "./exam-results/external-exam-result-editor";
import { formatExamForSoap } from "./exam-soap-text";
import { RequiredMark } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/empty-state";

interface ExamsPanelProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId?: string | null;
  readonly refreshKey?: number;
  readonly canInsertToSoap?: boolean;
  readonly onInsertToSoap?: (formattedText: string) => void;
  readonly onCountChange?: (count: number) => void;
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

  // Inline "Registrar exame" form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newExamName, setNewExamName] = useState("");
  const [newExamCategory, setNewExamCategory] = useState<string | null>(null);
  const [newClinicalIndication, setNewClinicalIndication] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // Inline "Lançar Resultado" form state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);

  // Per-analyte lab values (spec 04, D4): the order whose table is open, or the external result form.
  const [valuesOrderId, setValuesOrderId] = useState<string | null>(null);
  const [showExternalForm, setShowExternalForm] = useState(false);

  // Brief confirmation state after inserting into SOAP
  const [insertedOrderId, setInsertedOrderId] = useState<string | null>(null);
  const insertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const examSuggestions = useMemo(() => searchExams(newExamName, 12), [newExamName]);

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
      const parsed = examOrdersResponseSchema.safeParse(json);
      if (parsed.success) {
        const loaded = parsed.data.data;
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
  }

  function closeResultEditor(): void {
    setEditingOrderId(null);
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
            newClinicalIndication.trim().length > 0 ? newClinicalIndication.trim() : null,
        }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível registrar o exame."));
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
        className={`rounded-lg border p-2.5 transition-colors ${
          order.status === "RESULT_RECEIVED"
            ? "border-primary-300 bg-neutral-50"
            : order.status === "PENDING"
              ? "border-warning-200 bg-warning-50/40"
              : "border-neutral-100 bg-white"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold leading-snug text-neutral-900">{order.examName}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-neutral-900/65">
              {order.examCategory !== null && (
                <span className="rounded-md bg-primary-50 px-1.5 py-0.5 text-xs font-semibold text-primary-700">
                  {order.examCategory}
                </span>
              )}
              <span className="tabular-nums">
                Solicitado em {formatDateTimeBahia(order.createdAt).split(",")[0]}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1">
            {order.hasCriticalValues && <CriticalBadge />}
            {order.status === "PENDING" && (
              <span className="inline-flex items-center rounded-full border border-warning-300 bg-warning-50 px-2 py-0.5 text-xs font-semibold text-warning-900">
                Aguardando Resultado
              </span>
            )}
            {order.status === "RESULT_RECEIVED" && (
              <span className="inline-flex items-center rounded-full border border-primary-300 bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-700">
                PDF Anexado
              </span>
            )}
            {order.status === "REVIEWED" && order.resultClassification !== null && (
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${CLASSIFICATION_BADGE_CLASSES[order.resultClassification]}`}
              >
                {CLASSIFICATION_LABELS[order.resultClassification]}
              </span>
            )}
            {order.status === "REVIEWED" && order.resultClassification === null && (
              <span className="inline-flex items-center rounded-full border border-success-200 bg-success-50 px-2 py-0.5 text-xs font-semibold text-success-800">
                Revisado
              </span>
            )}
          </div>
        </div>

        {order.clinicalIndication !== null && (
          <p className="mt-1 text-xs text-neutral-900/70">Indicação: {order.clinicalIndication}</p>
        )}

        {order.resultDate !== null && (
          <p className="mt-1 text-xs font-medium tabular-nums text-neutral-900/75">
            Resultado em {formatBirthDatePtBr(order.resultDate)}
          </p>
        )}

        {order.resultSummary !== null && (
          <p className="mt-1 whitespace-pre-wrap rounded-lg border border-neutral-100 bg-neutral-50 px-2 py-1.5 text-xs text-neutral-900">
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
              className={`rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
                order.status === "REVIEWED"
                  ? "border border-neutral-200 bg-white text-neutral-900 hover:bg-neutral-50"
                  : "bg-primary-600 text-white hover:bg-primary-700"
              }`}
            >
              {order.status === "REVIEWED" ? "Editar Resultado" : "Lançar Resultado"}
            </button>
          )}
          {order.status !== "CANCELLED" && valuesOrderId !== order.id && (
            <button
              type="button"
              onClick={() => {
                setValuesOrderId(order.id);
              }}
              aria-label={`Lançar valores de ${order.examName}`}
              className="rounded-lg border border-primary-300 bg-white px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50"
            >
              Valores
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
              className="rounded-lg border border-primary-300 bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isInserted ? "Inserido no Objetivo" : "Inserir no Objetivo (SOAP)"}
            </button>
          )}

          {order.resultAttachment !== null && (
            <a
              href={`/api/v1/attachments/${order.resultAttachment.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-900 transition-colors hover:bg-neutral-50 hover:text-primary-700"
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
              <span className="max-w-[140px] truncate">{order.resultAttachment.fileName}</span>
            </a>
          )}
        </div>

        {isEditing && (
          <ExamOrderReviewForm
            order={order}
            patientId={patientId}
            encounterId={encounterId}
            clinicalRecordId={clinicalRecordId}
            onError={setErrorMessage}
            onCancel={closeResultEditor}
            onSaved={async () => {
              closeResultEditor();
              await loadOrders();
            }}
          />
        )}
        {valuesOrderId === order.id && (
          <ExamResultValuesEditor
            examOrderId={order.id}
            onSaved={() => {
              setValuesOrderId(null);
              void loadOrders();
            }}
            onCancel={() => {
              setValuesOrderId(null);
            }}
          />
        )}
      </li>
    );
  }

  return (
    <div className="space-y-3 p-3.5">
      <ExamsPanelHeader
        isCreateOpen={showCreateForm}
        isExternalOpen={showExternalForm}
        onToggleCreate={() => {
          setErrorMessage(null);
          setShowCreateForm((prev) => !prev);
        }}
        onToggleExternal={() => {
          setShowExternalForm((prev) => !prev);
        }}
      />

      {showExternalForm && (
        <ExternalExamResultEditor
          patientId={patientId}
          onSaved={() => {
            setShowExternalForm(false);
            void loadOrders();
          }}
          onCancel={() => {
            setShowExternalForm(false);
          }}
        />
      )}

      {errorMessage !== null && (
        <div
          role="alert"
          className="rounded-lg border border-danger-300 bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-900"
        >
          {errorMessage}
        </div>
      )}

      {showCreateForm && (
        <Form
          onSubmit={handleCreateExamOrder}
          className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5"
        >
          <div>
            <label
              htmlFor="new-exam-name"
              className="mb-0.5 block text-sm font-medium text-neutral-800"
            >
              Nome do Exame
              <RequiredMark />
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
              className="!rounded-lg !border-neutral-200 !px-2.5 !py-1.5 !pr-8 !text-xs !text-neutral-900"
              renderOption={(item) => (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-neutral-900">
                    {item.name}
                  </span>
                  <span className="shrink-0 rounded-md bg-primary-50 px-1.5 py-0.5 text-xs font-semibold text-primary-700">
                    {item.category}
                  </span>
                </div>
              )}
            />
          </div>

          <div>
            <label
              htmlFor="new-exam-indication"
              className="mb-0.5 block text-sm font-medium text-neutral-800"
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
              className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false);
              }}
              className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isCreating}
              className="rounded-lg bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {isCreating ? "Registrando..." : "Registrar"}
            </button>
          </div>
        </Form>
      )}

      {isLoading ? (
        <p className="py-4 text-center text-xs text-neutral-500">
          Carregando exames do paciente...
        </p>
      ) : sortedAwaitingOrders.length === 0 && reviewedOrders.length === 0 ? (
        <EmptyState
          title="Nenhum exame registrado para este paciente"
          description="Exames solicitados na aba Documentos aparecem aqui automaticamente, ou clique em “Registrar exame”."
        />
      ) : (
        <div className="space-y-3.5">
          {/* Pending / Awaiting Review Section */}
          {sortedAwaitingOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-primary-700">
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
                <h4 className="text-xs font-semibold text-neutral-900/70">
                  Histórico Revisado ({reviewedOrders.length})
                </h4>
              </div>
              <ul className="space-y-2">{reviewedOrders.map((order) => renderOrderCard(order))}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
