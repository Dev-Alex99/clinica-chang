"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  RotateCcwIcon,
} from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { adminUsersResponseSchema, auditLogsResponseSchema } from "./admin-dtos";
import { useAdminQuery } from "./admin-request";
import {
  TABLE,
  TABLE_BODY,
  TABLE_CONTAINER,
  TABLE_HEAD,
  TABLE_HEAD_CELL,
  TABLE_MESSAGE_CELL,
} from "./admin-table";
import { downloadAuditCsv } from "./audit-csv-download";
import { groupConsecutiveAuditEvents } from "./audit-event-groups";
import { AuditEventRows } from "./audit-event-rows";
import { AuditFilterBar } from "./audit-filter-bar";
import {
  auditFilterParams,
  type AuditFilters,
  readAuditFilters,
  writeAuditFiltersToAddress,
} from "./audit-filters";

/** Events per page; repeats on a page are joined into one row, so a page holds fewer rows. */
export const AUDIT_PAGE_SIZE = 100;

const LOAD_ERROR = "Não foi possível consultar o registro de atividades.";
const PEOPLE_ERROR = "Não foi possível carregar a equipe para o filtro.";

const COLUMNS = ["Data e hora", "Usuário", "Atividade", "Área", "Origem"] as const;

const NUMBER = new Intl.NumberFormat("pt-BR");

function auditUrl(offset: number, filters: AuditFilters): string {
  const params = new URLSearchParams({ limit: String(AUDIT_PAGE_SIZE), offset: String(offset) });
  for (const [key, value] of auditFilterParams(filters)) params.set(key, value);
  return `/api/v1/admin/audit-logs?${params.toString()}`;
}

/**
 * Administração › Registro de atividades (09/04): who did what and when, filtered by person, kind
 * of activity, area and period (kept in the address), repeats joined into one row that opens to
 * every event. The CSV holds every event that matches, never grouped.
 */
export function AuditSection() {
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<AuditFilters>(() => readAuditFilters(searchParams));
  const [offset, setOffset] = useState(0);
  const [exportState, setExportState] = useState<{
    readonly busy: boolean;
    readonly error: string | null;
  }>({ busy: false, error: null });
  const logs = useAdminQuery(auditUrl(offset, filters), auditLogsResponseSchema, LOAD_ERROR);
  const people = useAdminQuery("/api/v1/admin/users", adminUsersResponseSchema, PEOPLE_ERROR);
  const items = logs.data?.data ?? [];
  const total = logs.data?.pagination.total ?? 0;
  const groups = groupConsecutiveAuditEvents(items);

  const changeFilters = (next: AuditFilters) => {
    setFilters(next);
    setOffset(0);
    setExportState({ busy: false, error: null });
    writeAuditFiltersToAddress(next);
  };

  const exportCsv = async () => {
    setExportState({ busy: true, error: null });
    const error = await downloadAuditCsv(auditFilterParams(filters));
    setExportState({ busy: false, error });
  };

  return (
    <Panel
      title="Atividades"
      actions={
        <>
          <Button size="sm" icon={<RotateCcwIcon />} onClick={logs.reload}>
            Atualizar
          </Button>
          <Button
            size="sm"
            icon={<DownloadIcon />}
            loading={exportState.busy}
            onClick={() => void exportCsv()}
          >
            Exportar CSV
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <AuditFilterBar
          filters={filters}
          people={people.data?.users ?? []}
          onChange={changeFilters}
        />
        {exportState.error === null ? null : (
          <InlineAlert tone="error">{exportState.error}</InlineAlert>
        )}
        {logs.error === null ? null : <InlineAlert tone="error">{logs.error}</InlineAlert>}
        <div className={TABLE_CONTAINER}>
          <table className={TABLE}>
            <caption className="sr-only">Registro de atividades da clínica</caption>
            <thead className={TABLE_HEAD}>
              <tr>
                {COLUMNS.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className={`${TABLE_HEAD_CELL} ${column === "Origem" ? "text-right" : ""}`}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={TABLE_BODY}>
              {logs.isLoading ? (
                <tr>
                  <td colSpan={COLUMNS.length} className={TABLE_MESSAGE_CELL}>
                    <LoadingState label="Carregando registro de atividades" rows={5} />
                  </td>
                </tr>
              ) : groups.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className={`${TABLE_MESSAGE_CELL} text-neutral-600`}>
                    Nenhuma atividade encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                groups.map((group) => <AuditEventRows key={group.newest.id} group={group} />)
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
              : `Exibindo ${NUMBER.format(offset + 1)}–${NUMBER.format(Math.min(offset + items.length, total))} de ${NUMBER.format(total)} eventos`}
            {groups.length < items.length ? (
              <span className="text-neutral-600">
                {` · repetições agrupadas em ${String(groups.length)} linhas`}
              </span>
            ) : null}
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
