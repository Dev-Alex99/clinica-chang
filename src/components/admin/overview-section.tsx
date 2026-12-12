"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DownloadIcon, RotateCcwIcon, ShieldCheckIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { formatDateBahiaLabel, formatMinutesMetric, getTodayBahiaDateString } from "./admin-format";
import { dailyReportResponseSchema, overviewResponseSchema } from "./admin-dtos";
import type { DailyReportMetrics, TodayOperationalCounts } from "./admin-dtos";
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

const OVERVIEW_ERROR = "Não foi possível carregar o movimento de hoje.";
const REPORT_ERROR = "Não foi possível carregar o resumo operacional do dia.";

const overviewCounts = overviewResponseSchema.transform((body) => body.data.todayOperationalCounts);
const dailyReport = dailyReportResponseSchema.transform((body) => body.data);

const KPIS: readonly {
  readonly key: keyof Omit<TodayOperationalCounts, "dateBahia">;
  readonly label: string;
}[] = [
  { key: "totalAppointments", label: "Agendamentos" },
  { key: "waiting", label: "Aguardando" },
  { key: "inProgress", label: "Em atendimento" },
  { key: "finished", label: "Finalizados" },
];

const METRIC_COLUMNS: readonly {
  readonly label: string;
  readonly value: (row: DailyReportMetrics) => string;
}[] = [
  { label: "Finalizados", value: (row) => String(row.finishedCount) },
  { label: "Em atendimento", value: (row) => String(row.inProgressCount) },
  { label: "Aguardando", value: (row) => String(row.waitingCount) },
  { label: "Faltas", value: (row) => String(row.noShowCount) },
  { label: "Espera média", value: (row) => formatMinutesMetric(row.avgWaitMinutes) },
  { label: "Consulta média", value: (row) => formatMinutesMetric(row.avgConsultationMinutes) },
];

function MetricCells({ row }: { readonly row: DailyReportMetrics }) {
  return METRIC_COLUMNS.map((column) => (
    <td
      key={column.label}
      data-label={column.label}
      className={`${TABLE_CELL} text-right tabular-nums whitespace-nowrap`}
    >
      {column.value(row)}
    </td>
  ));
}

/** Administração › Visão geral: today's counters and the day's operational summary. */
export function OverviewSection() {
  const counts = useAdminQuery("/api/v1/admin/overview", overviewCounts, OVERVIEW_ERROR);
  const [reportDate, setReportDate] = useState(getTodayBahiaDateString);
  const report = useAdminQuery(
    `/api/v1/admin/reports/daily?date=${encodeURIComponent(reportDate)}`,
    dailyReport,
    REPORT_ERROR,
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-1.5 text-sm text-neutral-700">
          <ShieldCheckIcon />A administração não tem acesso ao conteúdo clínico.
        </p>
        <Button
          size="sm"
          icon={<RotateCcwIcon />}
          onClick={() => {
            counts.reload();
            report.reload();
          }}
        >
          Atualizar
        </Button>
      </div>

      <section aria-labelledby="admin-today-title" className="flex flex-col gap-2">
        <h2 id="admin-today-title" className="text-base font-semibold text-neutral-900">
          Hoje
          {counts.data === null ? null : (
            <span className="ml-2 text-sm font-normal text-neutral-600 tabular-nums">
              {formatDateBahiaLabel(counts.data.dateBahia)}
            </span>
          )}
        </h2>
        {counts.error === null ? null : <InlineAlert tone="error">{counts.error}</InlineAlert>}
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-neutral-200 bg-neutral-200 sm:grid-cols-4">
          {KPIS.map((kpi) => (
            <div key={kpi.key} className="flex flex-col gap-1 bg-white px-4 py-3">
              <dt className="text-sm text-neutral-600">{kpi.label}</dt>
              <dd className="font-display text-2xl font-semibold text-neutral-900 tabular-nums">
                {counts.data === null ? "—" : counts.data[kpi.key]}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <Panel
        title="Resumo operacional do dia"
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-neutral-700">
              Data
              <input
                type="date"
                value={reportDate}
                onChange={(event) => {
                  const next = event.target.value;
                  setReportDate(next.length > 0 ? next : getTodayBahiaDateString());
                }}
                className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-sm text-neutral-900 tabular-nums focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:h-11"
              />
            </label>
            <a
              href={`/api/v1/admin/reports/daily?date=${encodeURIComponent(reportDate)}&format=csv`}
              download={`resumo-${reportDate}.csv`}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
            >
              <DownloadIcon />
              Exportar CSV
            </a>
          </>
        }
      >
        {report.error === null ? null : <InlineAlert tone="error">{report.error}</InlineAlert>}
        <div className={TABLE_CONTAINER}>
          <table className={TABLE}>
            <caption className="sr-only">Resumo operacional do dia por profissional</caption>
            <thead className={TABLE_HEAD}>
              <tr>
                <th scope="col" className={TABLE_HEAD_CELL}>
                  Profissional
                </th>
                {METRIC_COLUMNS.map((column) => (
                  <th key={column.label} scope="col" className={`${TABLE_HEAD_CELL} text-right`}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={TABLE_BODY}>
              {report.isLoading ? (
                <tr>
                  <td colSpan={7} className={TABLE_MESSAGE_CELL}>
                    <LoadingState label="Carregando resumo operacional" rows={3} />
                  </td>
                </tr>
              ) : report.data === null || report.data.professionals.length === 0 ? (
                <tr>
                  <td colSpan={7} className={`${TABLE_MESSAGE_CELL} text-neutral-600`}>
                    Nenhum atendimento registrado nesta data.
                  </td>
                </tr>
              ) : (
                <>
                  {report.data.professionals.map((row) => (
                    <tr key={row.professionalId} className={TABLE_ROW}>
                      <th scope="row" className={`${TABLE_LEAD_CELL} font-medium text-neutral-900`}>
                        {row.professionalName}
                      </th>
                      <MetricCells row={row} />
                    </tr>
                  ))}
                  <tr className={`${TABLE_ROW} bg-neutral-50 font-semibold text-neutral-900`}>
                    <th scope="row" className={TABLE_LEAD_CELL}>
                      Total da clínica
                    </th>
                    <MetricCells row={report.data.totals} />
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
