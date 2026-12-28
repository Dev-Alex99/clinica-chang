"use client";

import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  DownloadIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import {
  DATA_SUBJECT_REQUEST_STATUSES,
  DATA_SUBJECT_REQUEST_STATUS_LABELS_PT,
  DATA_SUBJECT_RIGHT_LABELS_PT,
  isClosedDataSubjectRequestStatus,
  isDataSubjectRequestStatus,
} from "@/lib/privacy/data-subject-request-kinds";
import type { DataSubjectRequestStatus } from "@/lib/privacy/data-subject-request-kinds";
import { useAdminQuery } from "./admin-request";
import {
  TABLE,
  TABLE_BODY,
  TABLE_CELL,
  TABLE_CONTAINER,
  TABLE_HEAD,
  TABLE_HEAD_CELL,
  TABLE_LEAD_CELL,
  TABLE_MESSAGE_CELL,
  TABLE_ROW,
} from "./admin-table";
import { CreatePrivacyRequestDialog, HandlePrivacyRequestDialog } from "./privacy-request-dialogs";
import {
  dataSubjectRequestListResponseSchema,
  displayPatientName,
  formatCpfMasked,
  formatDateShortBahia,
} from "./privacy-request-dtos";
import type { DataSubjectRequestDto } from "./privacy-request-dtos";

const LOAD_ERROR = "Não foi possível carregar as solicitações de titulares (LGPD).";

const COLUMNS = [
  "Titular",
  "Direito (Art. 18)",
  "Status",
  "Prazo (15 dias)",
  "Identidade",
  "Ações",
] as const;

const PILL_BASE =
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap";

function RequestStatusBadge({ status }: { readonly status: DataSubjectRequestStatus }) {
  switch (status) {
    case "OPEN":
      return (
        <span className={`${PILL_BASE} border-warning-border bg-warning-bg text-warning-text`}>
          <ClockIcon size="sm" />
          {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[status]}
        </span>
      );
    case "IN_PROGRESS":
      return (
        <span className={`${PILL_BASE} border-primary-200 bg-primary-50 text-primary-800`}>
          <ClockIcon size="sm" />
          {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[status]}
        </span>
      );
    case "FULFILLED":
      return (
        <span className={`${PILL_BASE} border-success-border bg-success-bg text-success-text`}>
          <CheckCircleIcon size="sm" />
          {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[status]}
        </span>
      );
    case "DENIED":
      return (
        <span className={`${PILL_BASE} border-neutral-200 bg-neutral-100 text-neutral-700`}>
          <XCircleIcon size="sm" />
          {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[status]}
        </span>
      );
  }
}

function DeadlineCell({ request }: { readonly request: DataSubjectRequestDto }) {
  if (isClosedDataSubjectRequestStatus(request.status)) {
    return (
      <div className="flex flex-col gap-0.5 text-xs text-neutral-600 tabular-nums">
        <span>Prazo: {formatDateShortBahia(request.dueAt)}</span>
        {request.respondedAt !== null ? (
          <span>Respondida em {formatDateShortBahia(request.respondedAt)}</span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1 @max-2xl:items-end">
      <span className="text-sm text-neutral-900 tabular-nums">
        {formatDateShortBahia(request.dueAt)}
      </span>
      {request.isOverdue ? (
        <span className={`${PILL_BASE} border-danger-border bg-danger-bg text-danger-text`}>
          <AlertTriangleIcon size="sm" />
          Vencida
        </span>
      ) : request.isDueSoon ? (
        <span className={`${PILL_BASE} border-warning-border bg-warning-bg text-warning-text`}>
          <ClockIcon size="sm" />
          {request.daysRemaining <= 1
            ? "Vence hoje/amanhã"
            : `Vence em ${request.daysRemaining} dias`}
        </span>
      ) : (
        <span className="text-xs text-neutral-600 tabular-nums">
          {request.daysRemaining} dias restantes
        </span>
      )}
    </div>
  );
}

function buildRequestsUrl(
  statusFilter: "" | DataSubjectRequestStatus,
  overdueOnly: boolean,
  searchQuery: string,
): string {
  const params = new URLSearchParams({ limit: "50", offset: "0" });
  if (statusFilter !== "") params.set("status", statusFilter);
  if (overdueOnly) params.set("overdue", "true");
  const trimmed = searchQuery.trim();
  if (trimmed.length > 0) params.set("q", trimmed);
  return `/api/v1/admin/privacy-requests?${params.toString()}`;
}

export function PrivacyRequestsPanel() {
  const [statusFilter, setStatusFilter] = useState<"" | DataSubjectRequestStatus>("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [activeRequest, setActiveRequest] = useState<DataSubjectRequestDto | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const query = useAdminQuery(
    buildRequestsUrl(statusFilter, overdueOnly, appliedSearch),
    dataSubjectRequestListResponseSchema,
    LOAD_ERROR,
  );

  const items = query.data?.data ?? [];
  const summary = query.data?.summary ?? { openCount: 0, inProgressCount: 0, overdueCount: 0 };

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-200 bg-white px-4 py-3">
          <p className="text-xs font-medium text-neutral-600">Solicitações abertas</p>
          <p className="mt-1 text-2xl font-semibold text-neutral-900 tabular-nums">
            {summary.openCount}
          </p>
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white px-4 py-3">
          <p className="text-xs font-medium text-neutral-600">Em análise</p>
          <p className="mt-1 text-2xl font-semibold text-neutral-900 tabular-nums">
            {summary.inProgressCount}
          </p>
        </div>
        <div
          className={`rounded-lg border px-4 py-3 ${
            summary.overdueCount > 0
              ? "border-danger-border bg-danger-bg"
              : "border-neutral-200 bg-white"
          }`}
        >
          <p
            className={`text-xs font-medium ${
              summary.overdueCount > 0 ? "text-danger-text" : "text-neutral-600"
            }`}
          >
            Prazo vencido (&gt; 15 dias)
          </p>
          <p
            className={`mt-1 text-2xl font-semibold tabular-nums ${
              summary.overdueCount > 0 ? "text-danger-text" : "text-neutral-900"
            }`}
          >
            {summary.overdueCount}
          </p>
        </div>
      </div>

      <Panel
        title="Solicitações de titulares (LGPD Art. 18)"
        actions={
          <>
            <Button size="sm" icon={<RotateCcwIcon />} onClick={query.reload}>
              Atualizar
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<PlusIcon />}
              onClick={() => {
                setFeedback(null);
                setCreateOpen(true);
              }}
            >
              Registrar solicitação
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="privacy-status-filter"
                className="text-xs font-medium text-neutral-700"
              >
                Status
              </label>
              <select
                id="privacy-status-filter"
                value={statusFilter}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "") {
                    setStatusFilter("");
                  } else if (isDataSubjectRequestStatus(value)) {
                    setStatusFilter(value);
                  }
                }}
                className="h-9 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
              >
                <option value="">Todos os status</option>
                {DATA_SUBJECT_REQUEST_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[status]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex min-w-52 flex-1 flex-col gap-1">
              <label
                htmlFor="privacy-search-input"
                className="text-xs font-medium text-neutral-700"
              >
                Buscar titular
              </label>
              <div className="flex gap-2">
                <input
                  id="privacy-search-input"
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setAppliedSearch(searchInput);
                    }
                  }}
                  placeholder="Nome ou CPF do paciente..."
                  className="h-9 w-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                />
                <Button size="sm" onClick={() => setAppliedSearch(searchInput)}>
                  Filtrar
                </Button>
              </div>
            </div>

            <label className="inline-flex h-9 items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 text-sm text-neutral-800">
              <input
                type="checkbox"
                checked={overdueOnly}
                onChange={(event) => setOverdueOnly(event.target.checked)}
                className="h-4 w-4 rounded-md border-neutral-300 text-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
              />
              Somente vencidas
            </label>
          </div>

          {feedback !== null ? <InlineAlert tone="success">{feedback}</InlineAlert> : null}
          {query.error !== null ? <InlineAlert tone="error">{query.error}</InlineAlert> : null}

          <div className={TABLE_CONTAINER}>
            <table className={TABLE}>
              <caption className="sr-only">
                Solicitações de titulares de dados (LGPD Art. 18)
              </caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  {COLUMNS.map((column) => (
                    <th key={column} scope="col" className={TABLE_HEAD_CELL}>
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={TABLE_BODY}>
                {query.isLoading ? (
                  <tr>
                    <td colSpan={COLUMNS.length} className={TABLE_MESSAGE_CELL}>
                      <LoadingState label="Carregando solicitações de privacidade..." />
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={COLUMNS.length} className={TABLE_MESSAGE_CELL}>
                      <EmptyState
                        title="Nenhuma solicitação encontrada"
                        description="Quando um paciente ou responsável exercer um direito da LGPD (Art. 18), registre aqui para acompanhar o prazo legal de 15 dias."
                      />
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const closed = isClosedDataSubjectRequestStatus(item.status);
                    const patientName = displayPatientName(item);
                    return (
                      <tr key={item.id} className={TABLE_ROW}>
                        <td className={TABLE_LEAD_CELL}>
                          <div className="font-medium text-neutral-900">{patientName}</div>
                          <div className="text-xs text-neutral-600 tabular-nums">
                            {formatCpfMasked(item.patientCpf)} · Aberta em{" "}
                            {formatDateShortBahia(item.requestedAt)}
                          </div>
                        </td>
                        <td data-label="Direito (Art. 18)" className={TABLE_CELL}>
                          <span className="text-neutral-800">
                            {DATA_SUBJECT_RIGHT_LABELS_PT[item.rightType]}
                          </span>
                        </td>
                        <td data-label="Status" className={TABLE_CELL}>
                          <RequestStatusBadge status={item.status} />
                        </td>
                        <td data-label="Prazo (15 dias)" className={TABLE_CELL}>
                          <DeadlineCell request={item} />
                        </td>
                        <td data-label="Identidade" className={TABLE_CELL}>
                          {item.identityVerifiedAt !== null ? (
                            <span
                              className={`${PILL_BASE} border-success-border bg-success-bg text-success-text`}
                            >
                              <ShieldCheckIcon size="sm" />
                              Verificada
                            </span>
                          ) : (
                            <span
                              className={`${PILL_BASE} border-neutral-200 bg-neutral-100 text-neutral-700`}
                            >
                              Pendente
                            </span>
                          )}
                        </td>
                        <td data-label="Ações" className={TABLE_CELL}>
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setFeedback(null);
                                setActiveRequest(item);
                              }}
                            >
                              {closed ? "Ver detalhes" : "Tratar"}
                            </Button>
                            <ButtonLink
                              size="sm"
                              variant="ghost"
                              icon={<DownloadIcon />}
                              href={`/api/v1/patients/${item.patientId}/privacy-declaration`}
                              target="download"
                              aria-label={`Baixar declaração Art. 19 II de ${patientName}`}
                            >
                              Declaração Art. 19
                            </ButtonLink>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      {createOpen ? (
        <CreatePrivacyRequestDialog
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            setFeedback("Solicitação registrada com prazo legal de 15 dias (LGPD Art. 19, II).");
            query.reload();
          }}
        />
      ) : null}

      {activeRequest !== null ? (
        <HandlePrivacyRequestDialog
          request={activeRequest}
          onClose={() => setActiveRequest(null)}
          onUpdated={() => {
            setActiveRequest(null);
            setFeedback("Solicitação de titular atualizada com sucesso.");
            query.reload();
          }}
        />
      ) : null}
    </div>
  );
}
