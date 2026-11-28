"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import type { ClinicalRecordDto } from "./types";

interface HistoryPanelProps {
  readonly patientId: string;
  readonly currentEncounterId: string;
  readonly onCountChange?: (count: number) => void;
}

export function HistoryPanel({
  patientId,
  currentEncounterId,
  onCountChange,
}: HistoryPanelProps) {
  const [records, setRecords] = useState<readonly ClinicalRecordDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadHistory = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch(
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
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        const list = json.data as readonly ClinicalRecordDto[];
        setRecords(list);
        onCountChange?.(list.length);
      }
    } catch {
      setErrorMessage("Erro de comunicação ao carregar o histórico clínico do paciente.");
    } finally {
      setIsLoading(false);
    }
  }, [onCountChange, patientId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  return (
    <section className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-3">
        <div>
          <h3 className="text-base font-bold text-[#263547]">
            Histórico Clínico Médico
          </h3>
          <p className="text-xs text-[#263547]/70">
            Evoluções médicas anteriores e adendos registrados para este paciente (registros psicológicos são isolados conforme CFP/CRP).
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadHistory();
          }}
          className="rounded-lg border border-[#C3E7EC] bg-[#F4FAFB] px-3 py-1.5 text-xs font-semibold text-[#263547] hover:bg-[#E6F6F8]"
        >
          Atualizar
        </button>
      </div>

      {errorMessage !== null && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
        >
          {errorMessage}
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-[#263547]/70">Carregando histórico clínico...</p>
      ) : records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-[#F4FAFB] p-8 text-center text-sm text-[#263547]/70">
          Nenhum prontuário médico anterior registrado para este paciente.
        </div>
      ) : (
        <div className="space-y-4">
          {records.map((record) => {
            const isCurrent = record.encounterId === currentEncounterId;
            return (
              <article
                key={record.id}
                className={`rounded-xl border p-4 ${
                  isCurrent
                    ? "border-[#1E7A84] bg-[#E6F6F8]/40"
                    : "border-[#C3E7EC] bg-white"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E6F6F8] pb-2.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#263547]">
                        {record.specialtyNamePt}
                      </span>
                      {isCurrent && (
                        <span className="rounded-full bg-[#263547] px-2 py-0.5 text-[11px] font-semibold text-white">
                          Atendimento Atual
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          record.status === "SIGNED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {record.status === "SIGNED" ? "Assinado" : "Rascunho"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#263547]/75">
                      {record.professional.fullName} ({record.professional.councilType}{" "}
                      {record.professional.councilNumber}/{record.professional.councilUf}) •{" "}
                      {formatDateTimeBahia(record.signedAt ?? record.createdAt)}
                    </p>
                  </div>

                  {record.contentHash !== null && (
                    <span
                      title={`SHA-256: ${record.contentHash}`}
                      className="rounded bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600"
                    >
                      SHA-256: {record.contentHash.slice(0, 12)}…
                    </span>
                  )}
                </div>

                {(record.primaryCid10Code !== null ||
                  record.secondaryCid10Codes.length > 0 ||
                  record.ciap2Codes.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {record.primaryCid10Code !== null && (
                      <span className="rounded-full bg-[#263547] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        CID-10 Principal: {record.primaryCid10Code}
                      </span>
                    )}
                    {record.secondaryCid10Codes.map((code) => (
                      <span
                        key={code}
                        className="rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold text-[#263547]"
                      >
                        CID-10: {code}
                      </span>
                    ))}
                    {record.ciap2Codes.map((code) => (
                      <span
                        key={code}
                        className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700"
                      >
                        CIAP-2: {code}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-3 grid gap-2.5 text-xs text-[#263547] sm:grid-cols-2">
                  {record.subjective !== null && (
                    <div className="rounded-lg bg-[#F4FAFB] p-2.5">
                      <p className="font-bold text-[#1E7A84]">Subjetivo (S)</p>
                      <p className="mt-1 whitespace-pre-wrap">{record.subjective}</p>
                    </div>
                  )}
                  {record.objective !== null && (
                    <div className="rounded-lg bg-[#F4FAFB] p-2.5">
                      <p className="font-bold text-[#1E7A84]">Objetivo (O)</p>
                      <p className="mt-1 whitespace-pre-wrap">{record.objective}</p>
                    </div>
                  )}
                  {record.assessment !== null && (
                    <div className="rounded-lg bg-[#F4FAFB] p-2.5">
                      <p className="font-bold text-[#1E7A84]">Avaliação (A)</p>
                      <p className="mt-1 whitespace-pre-wrap">{record.assessment}</p>
                    </div>
                  )}
                  {record.plan !== null && (
                    <div className="rounded-lg bg-[#F4FAFB] p-2.5">
                      <p className="font-bold text-[#1E7A84]">Plano (P)</p>
                      <p className="mt-1 whitespace-pre-wrap">{record.plan}</p>
                    </div>
                  )}
                </div>

                {record.addendums.length > 0 && (
                  <div className="mt-3 border-t border-[#E6F6F8] pt-3">
                    <p className="mb-2 text-xs font-bold text-[#263547]">
                      Adendos ({record.addendums.length})
                    </p>
                    <ul className="space-y-2">
                      {record.addendums.map((addendum) => (
                        <li
                          key={addendum.id}
                          className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-amber-950">
                              Motivo: {addendum.reason}
                            </span>
                            <span className="text-[11px] text-amber-900/75">
                              {addendum.author.fullName} ({addendum.author.councilType}{" "}
                              {addendum.author.councilNumber}/{addendum.author.councilUf}) •{" "}
                              {formatDateTimeBahia(addendum.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-[#263547]">
                            {addendum.content}
                          </p>
                        </li>
                      ))}
                    </ul>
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
