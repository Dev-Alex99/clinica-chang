"use client";

import { useState } from "react";
import { formatDateTimeBahia } from "./workspace-model";
import type { PsychologyRecordDto } from "./workspace-model";

export interface PsychologySessionHistoryProps {
  /** The psychologist's other sessions with the patient, newest first. */
  readonly previousRecords: readonly PsychologyRecordDto[];
  readonly isLoadingData: boolean;
}

/** "Sessões Anteriores": the psychologist's own earlier sessions, decrypted for her only. */
export function PsychologySessionHistory({
  previousRecords,
  isLoadingData,
}: PsychologySessionHistoryProps) {
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs">
      <h2 className="text-sm font-bold text-neutral-900">
        Sessões Anteriores (<span className="tabular-nums">{previousRecords.length}</span>)
      </h2>
      <p className="mt-0.5 text-[11px] text-neutral-500">
        Histórico restrito ao seu CRP com sigilo profissional garantido.
      </p>

      {isLoadingData ? (
        <div className="mt-3 space-y-2">
          <div className="h-12 animate-pulse rounded-xl bg-neutral-100" />
          <div className="h-12 animate-pulse rounded-xl bg-neutral-100" />
        </div>
      ) : previousRecords.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-neutral-200 bg-neutral-50 p-3 text-center text-xs text-neutral-500">
          Nenhuma sessão psicológica anterior registrada para este paciente.
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {previousRecords.map((rec) => {
            const isExpanded = expandedHistoryId === rec.id;
            return (
              <li
                key={rec.id}
                className="rounded-xl border border-neutral-200 bg-neutral-50/70 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setExpandedHistoryId((prev) => (prev === rec.id ? null : rec.id))}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                >
                  <div>
                    <p className="text-xs font-bold tabular-nums text-neutral-900">
                      {rec.sessionNumber !== null
                        ? `Sessão nº ${rec.sessionNumber}`
                        : "Sessão Psicológica"}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-neutral-500">
                      {formatDateTimeBahia(rec.signedAt ?? rec.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        rec.status === "SIGNED"
                          ? "bg-success-50 text-success-800 ring-1 ring-success-200"
                          : "bg-warning-50 text-warning-800 ring-1 ring-warning-200"
                      }`}
                    >
                      {rec.status === "SIGNED" ? "Assinado" : "Rascunho"}
                    </span>
                    <span className="text-xs font-semibold text-primary-700">
                      {isExpanded ? "Ocultar" : "Ler"}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="space-y-2 border-t border-neutral-200 bg-white px-3 py-2.5 text-xs text-neutral-900">
                    <div>
                      <p className="font-semibold text-primary-700">Demanda / Queixa</p>
                      <p className="mt-0.5 whitespace-pre-wrap">{rec.content.demandOrComplaint}</p>
                    </div>
                    <div>
                      <p className="font-semibold text-primary-700">Evolução</p>
                      <p className="mt-0.5 whitespace-pre-wrap">{rec.content.sessionEvolution}</p>
                    </div>
                    {rec.content.therapeuticPlan !== undefined &&
                      rec.content.therapeuticPlan !== null && (
                        <div>
                          <p className="font-semibold text-primary-700">Plano Terapêutico</p>
                          <p className="mt-0.5 whitespace-pre-wrap">
                            {rec.content.therapeuticPlan}
                          </p>
                        </div>
                      )}
                    {rec.content.interventions !== undefined &&
                      rec.content.interventions !== null && (
                        <div>
                          <p className="font-semibold text-primary-700">Intervenções</p>
                          <p className="mt-0.5 whitespace-pre-wrap">{rec.content.interventions}</p>
                        </div>
                      )}
                    {rec.content.riskAssessment !== undefined &&
                      rec.content.riskAssessment !== null && (
                        <div>
                          <p className="font-semibold text-primary-700">Avaliação de Risco</p>
                          <p className="mt-0.5 whitespace-pre-wrap">{rec.content.riskAssessment}</p>
                        </div>
                      )}
                    {rec.content.nextSessionFocus !== undefined &&
                      rec.content.nextSessionFocus !== null && (
                        <div>
                          <p className="font-semibold text-primary-700">Foco da Próxima Sessão</p>
                          <p className="mt-0.5 whitespace-pre-wrap">
                            {rec.content.nextSessionFocus}
                          </p>
                        </div>
                      )}
                    {rec.addendums.length > 0 && (
                      <div className="border-t border-neutral-100 pt-2">
                        <p className="font-semibold text-neutral-900">
                          Adendos (<span className="tabular-nums">{rec.addendums.length}</span>)
                        </p>
                        <ul className="mt-1 space-y-1.5">
                          {rec.addendums.map((add) => (
                            <li key={add.id} className="rounded-lg bg-neutral-50 p-2 text-[11px]">
                              <span className="font-semibold tabular-nums text-primary-700">
                                {formatDateTimeBahia(add.createdAt)}
                              </span>
                              <p className="mt-0.5 whitespace-pre-wrap">{add.content}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
