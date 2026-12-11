import type { FormEvent, ReactNode } from "react";
import { formatDateTimeBahia } from "./workspace-model";
import type { PsychologyRecordDto, SessionFormState } from "./workspace-model";

export type SessionFormField = keyof SessionFormState;

export interface PsychologySessionFormProps {
  readonly form: SessionFormState;
  readonly onFieldChange: (field: SessionFormField, value: string) => void;
  /** The record of this encounter, once saved. */
  readonly currentRecord: PsychologyRecordDto | null;
  readonly isLoadingData: boolean;
  readonly hasLoadError: boolean;
  readonly isSigned: boolean;
  /** Signed, or being signed: the fields are read-only. */
  readonly isReadOnly: boolean;
  readonly isSummaryExpanded: boolean;
  readonly onToggleSummary: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Aids shown above the fields while the session is written (previous focus, templates). */
  readonly children?: ReactNode;
}

/** "Registro da Sessão Psicológica": the confidential session fields of the encounter. */
export function PsychologySessionForm({
  form,
  onFieldChange,
  currentRecord,
  isLoadingData,
  hasLoadError,
  isSigned,
  isReadOnly,
  isSummaryExpanded,
  onToggleSummary,
  onSubmit,
  children,
}: PsychologySessionFormProps) {
  return (
    <section className="rounded-2xl border border-[var(--brand-aqua-border)] bg-white p-4 shadow-xs">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-[#263547]">
            Registro da Sessão Psicológica
          </h2>
          <p className="text-xs text-slate-500">
            Sigilo profissional garantido — conteúdo restrito ao psicólogo responsável.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentRecord === null ? (
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              Novo Registro
            </span>
          ) : currentRecord.status === "SIGNED" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-800 ring-1 ring-emerald-200">
              Assinado • {formatDateTimeBahia(currentRecord.signedAt)}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
              Rascunho Salvo
            </span>
          )}
        </div>
      </div>

      {hasLoadError && !isLoadingData ? (
        <p className="py-4 text-sm text-slate-600">
          Registro indisponível. Use &quot;Tentar novamente&quot; acima.
        </p>
      ) : isLoadingData ? (
        <div className="space-y-3 py-4">
          <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
          <div className="h-20 w-full animate-pulse rounded bg-slate-100" />
          <div className="h-28 w-full animate-pulse rounded bg-slate-100" />
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-3.5">
          {children}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
            <div className="sm:col-span-1">
              <label
                htmlFor="sessionNumber"
                className="block text-xs font-semibold text-[#263547]"
              >
                Número da Sessão
              </label>
              <input
                id="sessionNumber"
                type="number"
                min={1}
                max={10000}
                disabled={isReadOnly}
                value={form.sessionNumber}
                onChange={(e) =>
                  onFieldChange("sessionNumber", e.target.value)
                }
                placeholder="Ex.: 1"
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="demandOrComplaint"
                className="block text-xs font-semibold text-[#263547]"
              >
                Demanda / Queixa <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="demandOrComplaint"
                rows={2}
                required
                disabled={isReadOnly}
                value={form.demandOrComplaint}
                onChange={(e) =>
                  onFieldChange("demandOrComplaint", e.target.value)
                }
                placeholder="Descreva a demanda apresentada pelo paciente nesta sessão..."
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="sessionEvolution"
              className="block text-xs font-semibold text-[#263547]"
            >
              Evolução da Sessão <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="sessionEvolution"
              rows={4}
              required
              disabled={isReadOnly}
              value={form.sessionEvolution}
              onChange={(e) =>
                onFieldChange("sessionEvolution", e.target.value)
              }
              placeholder="Registre o desenvolvimento clínico, observações comportamentais e evolução terapêutica..."
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="therapeuticPlan"
                className="block text-xs font-semibold text-[#263547]"
              >
                Plano Terapêutico
              </label>
              <textarea
                id="therapeuticPlan"
                rows={2}
                disabled={isReadOnly}
                value={form.therapeuticPlan}
                onChange={(e) =>
                  onFieldChange("therapeuticPlan", e.target.value)
                }
                placeholder="Objetivos e diretrizes do acompanhamento..."
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>

            <div>
              <label
                htmlFor="interventions"
                className="block text-xs font-semibold text-[#263547]"
              >
                Intervenções
              </label>
              <textarea
                id="interventions"
                rows={2}
                disabled={isReadOnly}
                value={form.interventions}
                onChange={(e) =>
                  onFieldChange("interventions", e.target.value)
                }
                placeholder="Técnicas, manejos e intervenções realizadas..."
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="riskAssessment"
                className="block text-xs font-semibold text-[#263547]"
              >
                Avaliação de Risco
              </label>
              <textarea
                id="riskAssessment"
                rows={2}
                disabled={isReadOnly}
                value={form.riskAssessment}
                onChange={(e) =>
                  onFieldChange("riskAssessment", e.target.value)
                }
                placeholder="Fatores de proteção, sinais de alerta ou ausência de risco agudo..."
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>

            <div>
              <label
                htmlFor="nextSessionFocus"
                className="block text-xs font-semibold text-[#263547]"
              >
                Foco da Próxima Sessão
              </label>
              <textarea
                id="nextSessionFocus"
                rows={2}
                disabled={isReadOnly}
                value={form.nextSessionFocus}
                onChange={(e) =>
                  onFieldChange("nextSessionFocus", e.target.value)
                }
                placeholder="Tópicos e encaminhamentos planejados para o próximo encontro..."
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
          </div>

          {/* Collapsible Optional Multidisciplinary Summary */}
          <div className="rounded-xl border border-dashed border-[#1E7A84]/50 bg-[#E6F6F8]/60">
            <button
              type="button"
              aria-expanded={isSummaryExpanded}
              onClick={onToggleSummary}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex flex-wrap items-center gap-2">
                <svg
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 text-[#1E7A84] transition-transform ${
                    isSummaryExpanded ? "rotate-90" : ""
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="9 18 15 12 9 6" />
                </svg>
                <span className="text-xs font-bold text-[#1E7A84]">
                  Síntese Multiprofissional (Opcional)
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#263547] ring-1 ring-[#C3E7EC]">
                  Resolução CFP nº 01/2009
                </span>
              </div>
              <span className="shrink-0 text-[11px] font-semibold text-[#1E7A84]">
                {form.multidisciplinarySummary.trim().length > 0
                  ? isSummaryExpanded
                    ? "Preenchida • Ocultar"
                    : "Preenchida • Exibir"
                  : isSummaryExpanded
                    ? "Ocultar"
                    : "Expandir"}
              </span>
            </button>

            {isSummaryExpanded && (
              <div className="border-t border-[#C3E7EC] px-3.5 py-3">
                <p className="text-xs text-[#263547]/80">
                  Preencha apenas se houver informação estritamente necessária à continuidade
                  do cuidado multiprofissional. Nunca transcreva relatos íntimos ou conteúdos
                  sigilosos da sessão neste quadro.
                </p>
                <textarea
                  id="multidisciplinarySummary"
                  aria-label="Síntese Multiprofissional (Opcional)"
                  rows={3}
                  disabled={isReadOnly}
                  value={form.multidisciplinarySummary}
                  onChange={(e) =>
                    onFieldChange("multidisciplinarySummary", e.target.value)
                  }
                  placeholder="Opcional: breve síntese técnica estritamente necessária (deixe em branco para manter 100% restrito)..."
                  className="mt-2 block w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>
            )}
          </div>

          {/* Signed Metadata */}
          {isSigned && currentRecord !== null && currentRecord.signedAt !== null && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 tabular-nums">
              <p className="font-semibold">
                Assinado em {formatDateTimeBahia(currentRecord.signedAt).replace(", ", " às ")}
              </p>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
