"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon, RotateCcwIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { auditActionTone, type AuditActionTone } from "@/lib/audit/audit-action-tone";
import { AUDIT_ACTION_OPTIONS, getAuditActionLabel } from "@/lib/audit/audit-actions";
import {
  AUDIT_RESOURCE_TYPE_OPTIONS,
  getAuditResourceTypeLabel,
} from "@/lib/audit/audit-resource-types";
import { formatDateTimeBahia } from "./admin-format";
import { auditLogsResponseSchema } from "./admin-dtos";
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

export const AUDIT_PAGE_SIZE = 25;

const LOAD_ERROR = "Não foi possível consultar o registro de atividades.";

const ROLE_LABELS: Readonly<Record<string, string>> = {
  ADMIN: "Administração",
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  PLATFORM: "Plataforma",
};

const ACTION_BADGE_CLASSES: Readonly<Record<AuditActionTone, string>> = {
  danger: "border-danger-border bg-danger-bg text-danger-text",
  success: "border-success-border bg-success-bg text-success-text",
  psychology: "border-accent-200 bg-accent-50 text-accent-800",
  change: "border-warning-border bg-warning-bg text-warning-text",
  neutral: "border-neutral-200 bg-neutral-100 text-neutral-700",
};

const SELECT_CLASS =
  "h-8 rounded-md border border-neutral-300 bg-white px-2 text-sm text-neutral-900 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:h-11 max-sm:w-full";

function auditUrl(offset: number, action: string, resourceType: string): string {
  const params = new URLSearchParams({ limit: String(AUDIT_PAGE_SIZE), offset: String(offset) });
  if (action.length > 0) params.set("action", action);
  if (resourceType.length > 0) params.set("resourceType", resourceType);
  return `/api/v1/admin/audit-logs?${params.toString()}`;
}

/** Administração › Registro de atividades: the clinic's audit trail, filtered and paged. */
export function AuditSection() {
  const [offset, setOffset] = useState(0);
  const [action, setAction] = useState("");
  const [resourceType, setResourceType] = useState("");
  const logs = useAdminQuery(
    auditUrl(offset, action, resourceType),
    auditLogsResponseSchema,
    LOAD_ERROR,
  );
  const items = logs.data?.data ?? [];
  const total = logs.data?.pagination.total ?? 0;

  return (
    <Panel
      title="Atividades"
      actions={
        <search aria-label="Filtrar atividades" className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Atividade"
            value={action}
            onChange={(event) => {
              setAction(event.target.value);
              setOffset(0);
            }}
            className={SELECT_CLASS}
          >
            <option value="">Todas as atividades</option>
            {AUDIT_ACTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Área"
            value={resourceType}
            onChange={(event) => {
              setResourceType(event.target.value);
              setOffset(0);
            }}
            className={SELECT_CLASS}
          >
            <option value="">Todas as áreas</option>
            {AUDIT_RESOURCE_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <Button size="sm" icon={<RotateCcwIcon />} onClick={logs.reload}>
            Atualizar
          </Button>
        </search>
      }
    >
      <div className="flex flex-col gap-3">
        {logs.error === null ? null : <InlineAlert tone="error">{logs.error}</InlineAlert>}
        <div className={TABLE_CONTAINER}>
          <table className={TABLE}>
            <caption className="sr-only">Registro de atividades da clínica</caption>
            <thead className={TABLE_HEAD}>
              <tr>
                <th scope="col" className={TABLE_HEAD_CELL}>
                  Data e hora
                </th>
                <th scope="col" className={TABLE_HEAD_CELL}>
                  Usuário
                </th>
                <th scope="col" className={TABLE_HEAD_CELL}>
                  Atividade
                </th>
                <th scope="col" className={TABLE_HEAD_CELL}>
                  Área
                </th>
                <th scope="col" className={`${TABLE_HEAD_CELL} text-right`}>
                  Origem
                </th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY}>
              {logs.isLoading ? (
                <tr>
                  <td colSpan={5} className={TABLE_MESSAGE_CELL}>
                    <LoadingState label="Carregando registro de atividades" rows={5} />
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className={`${TABLE_MESSAGE_CELL} text-neutral-600`}>
                    Nenhuma atividade encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                items.map((log) => (
                  <tr key={log.id} className={TABLE_ROW}>
                    <td
                      className={`${TABLE_LEAD_CELL} whitespace-nowrap text-neutral-700 tabular-nums`}
                    >
                      {formatDateTimeBahia(log.createdAt)}
                    </td>
                    <td data-label="Usuário" className={TABLE_CELL}>
                      <span className="block min-w-0">
                        <span className="font-medium text-neutral-900">
                          {log.actorName ?? log.actorEmail ?? "Sistema"}
                        </span>
                        {log.actorRole === null ? null : (
                          <span className="text-neutral-600">
                            {" · "}
                            {ROLE_LABELS[log.actorRole] ?? log.actorRole}
                          </span>
                        )}
                        {log.actorEmail !== null && log.actorName !== null ? (
                          <span className="block text-xs break-all text-neutral-600">
                            {log.actorEmail}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td data-label="Atividade" className={TABLE_CELL}>
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${ACTION_BADGE_CLASSES[auditActionTone(log.action)]}`}
                      >
                        {getAuditActionLabel(log.action)}
                      </span>
                    </td>
                    <td data-label="Área" className={TABLE_CELL}>
                      {getAuditResourceTypeLabel(log.resourceType)}
                    </td>
                    <td
                      data-label="Origem"
                      className={`${TABLE_CELL} text-right whitespace-nowrap text-neutral-600 tabular-nums`}
                    >
                      {log.ipAddress ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <nav
          aria-label="Páginas do registro"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-3 text-sm text-neutral-700"
        >
          <p className="tabular-nums">
            {total === 0
              ? "Nenhum evento"
              : `Exibindo ${offset + 1}–${Math.min(offset + items.length, total)} de ${total} eventos`}
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              icon={<ChevronLeftIcon />}
              disabled={offset === 0 || logs.isLoading}
              onClick={() => setOffset((previous) => Math.max(0, previous - AUDIT_PAGE_SIZE))}
            >
              Anterior
            </Button>
            <Button
              size="sm"
              disabled={offset + AUDIT_PAGE_SIZE >= total || logs.isLoading}
              onClick={() => setOffset((previous) => previous + AUDIT_PAGE_SIZE)}
            >
              Próxima
              <ChevronRightIcon />
            </Button>
          </div>
        </nav>
      </div>
    </Panel>
  );
}
