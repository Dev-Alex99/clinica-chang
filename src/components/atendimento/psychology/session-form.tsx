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
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-neutral-900">Registro da Sessão Psicológica</h2>
          <p className="text-xs text-neutral-500">
            Sigilo profissional garantido — conteúdo restrito ao psicólogo responsável.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentRecord === null ? (
            <span className="inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-semibold text-neutral-700">
              Novo Registro
            </span>
          ) : currentRecord.status === "SIGNED" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-success-800 ring-1 ring-success-200">
              Assinado • {formatDateTimeBahia(currentRecord.signedAt)}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-warning-50 px-2.5 py-0.5 text-xs font-semibold text-warning-800 ring-1 ring-warning-200">
              Rascunho Salvo
            </span>
          )}
        </div>
      </div>

      {hasLoadError && !isLoadingData ? (
        <p className="py-4 text-sm text-neutral-600">
          Registro indisponível. Use &quot;Tentar novamente&quot; acima.
        </p>
      ) : isLoadingData ? (
        <div className="space-y-3 py-4">
          <div className="h-4 w-1/3 animate-pulse rounded bg-neutral-200" />
          <div className="h-20 w-full animate-pulse rounded bg-neutral-100" />
          <div className="h-28 w-full animate-pulse rounded bg-neutral-100" />
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-3.5">
          {children}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
            <div className="sm:col-span-1">
              <label
                htmlFor="sessionNumber"
                className="block text-xs font-semibold text-neutral-900"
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
                onChange={(e) => onFieldChange("sessionNumber", e.target.value)}
                placeholder="Ex.: 1"
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="demandOrComplaint"
                className="block text-xs font-semibold text-neutral-900"
              >
                Demanda / Queixa <span className="text-danger-600">*</span>
              </label>
              <textarea
                id="demandOrComplaint"
                rows={2}
                required
                disabled={isReadOnly}
                value={form.demandOrComplaint}
                onChange={(e) => onFieldChange("demandOrComplaint", e.target.value)}
                placeholder="Descreva a demanda apresentada pelo paciente nesta sessão..."
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="sessionEvolution"
              className="block text-xs font-semibold text-neutral-900"
            >
              Evolução da Sessão <span className="text-danger-600">*</span>
            </label>
            <textarea
              id="sessionEvolution"
              rows={4}
              required
              disabled={isReadOnly}
              value={form.sessionEvolution}
              onChange={(e) => onFieldChange("sessionEvolution", e.target.value)}
              placeholder="Registre o desenvolvimento clínico, observações comportamentais e evolução terapêutica..."
              className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="therapeuticPlan"
                className="block text-xs font-semibold text-neutral-900"
              >
                Plano Terapêutico
              </label>
              <textarea
                id="therapeuticPlan"
                rows={2}
                disabled={isReadOnly}
                value={form.therapeuticPlan}
                onChange={(e) => onFieldChange("therapeuticPlan", e.target.value)}
                placeholder="Objetivos e diretrizes do acompanhamento..."
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>

            <div>
              <label
                htmlFor="interventions"
                className="block text-xs font-semibold text-neutral-900"
              >
                Intervenções
              </label>
              <textarea
                id="interventions"
                rows={2}
                disabled={isReadOnly}
                value={form.interventions}
                onChange={(e) => onFieldChange("interventions", e.target.value)}
                placeholder="Técnicas, manejos e intervenções realizadas..."
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="riskAssessment"
                className="block text-xs font-semibold text-neutral-900"
              >
                Avaliação de Risco
              </label>
              <textarea
                id="riskAssessment"
                rows={2}
                disabled={isReadOnly}
                value={form.riskAssessment}
                onChange={(e) => onFieldChange("riskAssessment", e.target.value)}
                placeholder="Fatores de proteção, sinais de alerta ou ausência de risco agudo..."
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>

            <div>
              <label
                htmlFor="nextSessionFocus"
                className="block text-xs font-semibold text-neutral-900"
              >
                Foco da Próxima Sessão
              </label>
              <textarea
                id="nextSessionFocus"
                rows={2}
                disabled={isReadOnly}
                value={form.nextSessionFocus}
                onChange={(e) => onFieldChange("nextSessionFocus", e.target.value)}
                placeholder="Tópicos e encaminhamentos planejados para o próximo encontro..."
                className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
              />
            </div>
          </div>

          {/* Collapsible Optional Multidisciplinary Summary */}
          <div className="rounded-xl border border-dashed border-primary-600/50 bg-primary-50/60">
            <button
              type="button"
              aria-expanded={isSummaryExpanded}
              onClick={onToggleSummary}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex flex-wrap items-center gap-2">
                <svg
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 text-primary-700 transition-transform ${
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
                <span className="text-xs font-bold text-primary-700">
                  Síntese Multiprofissional (Opcional)
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-neutral-900 ring-1 ring-neutral-200">
                  Resolução CFP nº 01/2009
                </span>
              </div>
              <span className="shrink-0 text-[11px] font-semibold text-primary-700">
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
              <div className="border-t border-neutral-200 px-3.5 py-3">
                <p className="text-xs text-neutral-900/80">
                  Preencha apenas se houver informação estritamente necessária à continuidade do
                  cuidado multiprofissional. Nunca transcreva relatos íntimos ou conteúdos sigilosos
                  da sessão neste quadro.
                </p>
                <textarea
                  id="multidisciplinarySummary"
                  aria-label="Síntese Multiprofissional (Opcional)"
                  rows={3}
                  disabled={isReadOnly}
                  value={form.multidisciplinarySummary}
                  onChange={(e) => onFieldChange("multidisciplinarySummary", e.target.value)}
                  placeholder="Opcional: breve síntese técnica estritamente necessária (deixe em branco para manter 100% restrito)..."
                  className="mt-2 block w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60 disabled:bg-neutral-50 disabled:text-neutral-600"
                />
              </div>
            )}
          </div>

          {/* Signed Metadata */}
          {isSigned && currentRecord !== null && currentRecord.signedAt !== null && (
            <div className="rounded-xl border border-success-200 bg-success-50/70 px-3.5 py-2.5 text-xs text-success-900 tabular-nums">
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
