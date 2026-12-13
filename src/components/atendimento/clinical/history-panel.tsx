"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import type { ClinicalRecordDto } from "./types";
import { clinicalRecordListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import { apiFetch } from "@/lib/client/api-fetch";

interface HistoryPanelProps {
  readonly patientId: string;
  readonly currentEncounterId: string;
  /** A new value reloads the list (the current record was signed, the encounter finished). */
  readonly refreshKey?: string;
  readonly onCountChange?: (count: number) => void;
}

export function HistoryPanel({
  patientId,
  currentEncounterId,
  refreshKey,
  onCountChange,
}: HistoryPanelProps) {
  const [records, setRecords] = useState<readonly ClinicalRecordDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());

  const loadHistory = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(
        `/api/v1/clinical-records?patientId=${encodeURIComponent(patientId)}&limit=50`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar o histórico clínico."),
        );
        return;
      }
      const parsed = clinicalRecordListResponseSchema.safeParse(json);
      if (!parsed.success) {
        setErrorMessage(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setRecords(parsed.data.data);
      onCountChange?.(parsed.data.data.length);
    } catch {
      setErrorMessage("Erro de comunicação ao carregar o histórico clínico do paciente.");
    } finally {
      setIsLoading(false);
    }
  }, [onCountChange, patientId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshKey]);

  function toggleRecord(recordId: string): void {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(recordId)) {
        next.delete(recordId);
      } else {
        next.add(recordId);
      }
      return next;
    });
  }

  return (
    <section className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-neutral-900">Consultas Anteriores</h3>
        <div className="flex items-center gap-1.5">
          <a
            href={`/api/v1/patients/${patientId}/export`}
            target="_blank"
            rel="noopener noreferrer"
            title="Baixar cópia integral do prontuário médico em PDF (LGPD Art. 18)"
            className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900"
          >
            <svg
              className="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M10.75 2.75a.75.75 0 0 0-1.5 0v8.614L6.295 8.235a.75.75 0 1 0-1.09 1.03l4.25 4.5a.75.75 0 0 0 1.09 0l4.25-4.5a.75.75 0 0 0-1.09-1.03l-2.955 3.129V2.75Z" />
              <path d="M3.5 12.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 18h10.5A2.75 2.75 0 0 0 18 15.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z" />
            </svg>
            Exportar Prontuário (PDF)
          </a>
          <button
            type="button"
            onClick={() => {
              void loadHistory();
            }}
            className="rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-semibold text-neutral-900 transition-colors hover:bg-primary-50"
          >
            Atualizar
          </button>
        </div>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-danger-300 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-800"
        >
          {errorMessage}
        </div>
      )}

      {isLoading ? (
        <p className="py-4 text-center text-xs text-neutral-900/80">
          Carregando histórico clínico...
        </p>
      ) : records.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-200 bg-neutral-50 p-5 text-center text-xs text-neutral-900/70">
          Nenhum prontuário médico anterior registrado para este paciente.
        </div>
      ) : (
        <div className="space-y-2">
          {records.map((record) => {
            const isCurrent = record.encounterId === currentEncounterId;
            const isExpanded = expandedIds.has(record.id);
            const cidCodes = [
              ...(record.primaryCid10Code !== null ? [record.primaryCid10Code] : []),
              ...record.secondaryCid10Codes,
            ];

            return (
              <article
                key={record.id}
                className={`overflow-hidden rounded-lg border transition-colors ${
                  isCurrent ? "border-primary-600 bg-primary-50/35" : "border-neutral-200 bg-white"
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => {
                    toggleRecord(record.id);
                  }}
                  className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-primary-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold tabular-nums text-neutral-900">
                        {formatDateTimeBahia(record.signedAt ?? record.createdAt)}
                      </span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                          record.status === "SIGNED"
                            ? "bg-success-100 text-success-800"
                            : "bg-warning-100 text-warning-800"
                        }`}
                      >
                        {record.status === "SIGNED" ? "Assinado" : "Rascunho"}
                      </span>
                      {isCurrent && (
                        <span className="rounded-full bg-primary-600 px-1.5 py-0.5 text-xs font-semibold text-white">
                          Atual
                        </span>
                      )}
                    </div>

                    <p className="truncate text-xs text-neutral-900/80">
                      <span className="font-semibold text-primary-700">
                        {record.specialtyNamePt}
                      </span>{" "}
                      • {record.professional.fullName}
                    </p>

                    {(cidCodes.length > 0 || record.addendums.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {record.primaryCid10Code !== null && (
                          <span className="rounded-md bg-primary-600 px-1.5 py-0.5 font-mono text-xs font-semibold text-white">
                            {record.primaryCid10Code}
                          </span>
                        )}
                        {record.secondaryCid10Codes.map((code) => (
                          <span
                            key={code}
                            className="rounded-md border border-primary-300 bg-primary-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-neutral-900"
                          >
                            {code}
                          </span>
                        ))}
                        {record.addendums.length > 0 && (
                          <span className="rounded-md border border-warning-200 bg-warning-50 px-1.5 py-0.5 text-xs font-semibold text-warning-800">
                            +{record.addendums.length}{" "}
                            {record.addendums.length === 1 ? "adendo" : "adendos"}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <svg
                    className={`mt-0.5 h-4 w-4 shrink-0 text-neutral-500 transition-transform ${
                      isExpanded ? "rotate-180" : ""
                    }`}
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>

                {isExpanded && (
                  <div className="space-y-2 border-t border-neutral-100 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-900">
                    <p className="text-xs text-neutral-500">
                      {record.professional.fullName} ({record.professional.councilType}{" "}
                      {record.professional.councilNumber}/{record.professional.councilUf})
                    </p>

                    {record.ciap2Codes.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {record.ciap2Codes.map((code) => (
                          <span
                            key={code}
                            className="rounded-md border border-neutral-200 bg-neutral-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-neutral-700"
                          >
                            CIAP-2: {code}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      {record.subjective !== null && (
                        <div className="rounded-lg border border-neutral-100 bg-white p-2">
                          <p className="text-xs font-bold text-primary-700">S — Subjetivo</p>
                          <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                            {record.subjective}
                          </p>
                        </div>
                      )}
                      {record.objective !== null && (
                        <div className="rounded-lg border border-neutral-100 bg-white p-2">
                          <p className="text-xs font-bold text-primary-700">O — Objetivo</p>
                          <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                            {record.objective}
                          </p>
                        </div>
                      )}
                      {record.assessment !== null && (
                        <div className="rounded-lg border border-neutral-100 bg-white p-2">
                          <p className="text-xs font-bold text-primary-700">A — Avaliação</p>
                          <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                            {record.assessment}
                          </p>
                        </div>
                      )}
                      {record.plan !== null && (
                        <div className="rounded-lg border border-neutral-100 bg-white p-2">
                          <p className="text-xs font-bold text-primary-700">P — Plano</p>
                          <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">
                            {record.plan}
                          </p>
                        </div>
                      )}
                      {record.subjective === null &&
                        record.objective === null &&
                        record.assessment === null &&
                        record.plan === null && (
                          <p className="italic text-neutral-500">
                            Sem anotações SOAP registradas nesta evolução.
                          </p>
                        )}
                    </div>

                    {record.addendums.length > 0 && (
                      <div className="border-t border-neutral-100 pt-2">
                        <p className="mb-1.5 text-xs font-bold text-warning-900">
                          Adendos ({record.addendums.length})
                        </p>
                        <ul className="space-y-1.5">
                          {record.addendums.map((addendum) => (
                            <li
                              key={addendum.id}
                              className="rounded-lg border border-warning-200 bg-warning-50/70 p-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-bold text-warning-950">
                                  {addendum.reason}
                                </span>
                                <span className="tabular-nums text-warning-900/75">
                                  {formatDateTimeBahia(addendum.createdAt)}
                                </span>
                              </div>
                              <p className="mt-1 whitespace-pre-wrap text-neutral-900">
                                {addendum.content}
                              </p>
                              <p className="mt-1 text-xs text-warning-900/75">
                                {addendum.author.fullName} ({addendum.author.councilType}{" "}
                                {addendum.author.councilNumber}/{addendum.author.councilUf})
                              </p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
