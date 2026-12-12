"use client";

import { useId, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronDownIcon } from "@/components/ui/icons";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTimeBahia } from "./workspace-model";
import type { PsychologyRecordDto } from "./workspace-model";

export interface PsychologySessionHistoryProps {
  /** The psychologist's other sessions with the patient, newest first. */
  readonly previousRecords: readonly PsychologyRecordDto[];
  readonly isLoadingData: boolean;
}

type RecordContent = PsychologyRecordDto["content"];

const OPTIONAL_SECTIONS: readonly (readonly [keyof RecordContent, string])[] = [
  ["therapeuticPlan", "Plano terapêutico"],
  ["interventions", "Intervenções"],
  ["riskAssessment", "Avaliação de risco"],
  ["nextSessionFocus", "Foco da próxima sessão"],
];

function Section({ title, text }: { readonly title: string; readonly text: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-primary-800">{title}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap text-sm text-neutral-900">{text}</dd>
    </div>
  );
}

function SessionDetails({ record }: { readonly record: PsychologyRecordDto }) {
  const optional = OPTIONAL_SECTIONS.flatMap(([key, title]) => {
    const text = record.content[key];
    return typeof text === "string" && text.length > 0 ? [{ key, title, text }] : [];
  });
  return (
    <div className="space-y-3 border-t border-neutral-200 px-3 py-3">
      <dl className="space-y-2.5">
        <Section title="Demanda / queixa" text={record.content.demandOrComplaint} />
        <Section title="Evolução" text={record.content.sessionEvolution} />
        {optional.map((item) => (
          <Section key={item.key} title={item.title} text={item.text} />
        ))}
      </dl>
      {record.addendums.length > 0 && (
        <div className="border-t border-neutral-200 pt-2.5">
          <p className="text-xs font-semibold text-neutral-900">
            Adendos (<span className="tabular-nums">{record.addendums.length}</span>)
          </p>
          <ul className="mt-1.5 space-y-2">
            {record.addendums.map((addendum) => (
              <li key={addendum.id} className="text-sm text-neutral-900">
                <span className="text-xs font-medium tabular-nums text-neutral-600">
                  {formatDateTimeBahia(addendum.createdAt)}
                </span>
                <p className="mt-0.5 whitespace-pre-wrap">{addendum.content}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "Sessões anteriores": the psychologist's own earlier sessions, decrypted for her only. */
export function PsychologySessionHistory({
  previousRecords,
  isLoadingData,
}: PsychologySessionHistoryProps) {
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const detailsIdPrefix = useId();
  return (
    <Panel title={`Sessões anteriores (${previousRecords.length})`}>
      <p className="mb-3 text-sm text-neutral-600">
        Histórico restrito ao seu CRP com sigilo profissional garantido.
      </p>

      {isLoadingData ? (
        <LoadingState label="Carregando sessões anteriores" rows={2} />
      ) : previousRecords.length === 0 ? (
        <EmptyState title="Nenhuma sessão psicológica anterior registrada para este paciente." />
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
          {previousRecords.map((record) => {
            const isExpanded = expandedHistoryId === record.id;
            const detailsId = `${detailsIdPrefix}-${record.id}`;
            const title =
              record.sessionNumber !== null
                ? `Sessão nº ${record.sessionNumber}`
                : "Sessão psicológica";
            return (
              <li key={record.id}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={detailsId}
                  onClick={() =>
                    setExpandedHistoryId((prev) => (prev === record.id ? null : record.id))
                  }
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold tabular-nums text-neutral-900">
                      {title}
                    </span>
                    <span className="block text-xs tabular-nums text-neutral-600">
                      {formatDateTimeBahia(record.signedAt ?? record.createdAt)}
                    </span>
                  </span>
                  <StatusBadge kind="record" status={record.status} />
                  <span
                    className={`text-neutral-600 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                  >
                    <ChevronDownIcon />
                  </span>
                </button>
                {isExpanded && (
                  <div id={detailsId}>
                    <SessionDetails record={record} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
