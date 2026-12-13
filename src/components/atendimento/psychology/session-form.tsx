import { Form } from "@/components/ui/form";
import type { FormEvent, ReactNode } from "react";
import { Field } from "@/components/ui/field";
import { ChevronRightIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import type { FieldErrors } from "@/lib/client/validation-details";
import { formatDateTimeBahia } from "./workspace-model";
import type { PsychologyRecordDto, SessionFormState } from "./workspace-model";

export type SessionFormField = keyof SessionFormState;

export interface PsychologySessionFormProps {
  readonly form: SessionFormState;
  /** The fields the server refused in the last draft save, by control `name`. */
  readonly fieldErrors: FieldErrors;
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

interface TextFieldSpec {
  readonly field: Exclude<SessionFormField, "sessionNumber" | "multidisciplinarySummary">;
  readonly label: string;
  readonly rows: number;
  readonly placeholder: string;
  /** The message shown, after interaction, when a required field is left empty. */
  readonly requiredMessage?: string;
}

const DEMAND: TextFieldSpec = {
  field: "demandOrComplaint",
  label: "Demanda / queixa (obrigatório)",
  rows: 2,
  placeholder: "Descreva a demanda apresentada pelo paciente nesta sessão",
  requiredMessage: "Informe a demanda ou queixa da sessão.",
};

const EVOLUTION: TextFieldSpec = {
  field: "sessionEvolution",
  label: "Evolução da sessão (obrigatório)",
  rows: 5,
  placeholder: "Desenvolvimento clínico, observações comportamentais e evolução terapêutica",
  requiredMessage: "Informe a evolução da sessão.",
};

const OPTIONAL_PAIRS: readonly (readonly [TextFieldSpec, TextFieldSpec])[] = [
  [
    {
      field: "therapeuticPlan",
      label: "Plano terapêutico",
      rows: 2,
      placeholder: "Objetivos e diretrizes do acompanhamento",
    },
    {
      field: "interventions",
      label: "Intervenções",
      rows: 2,
      placeholder: "Técnicas, manejos e intervenções realizadas",
    },
  ],
  [
    {
      field: "riskAssessment",
      label: "Avaliação de risco",
      rows: 2,
      placeholder: "Fatores de proteção, sinais de alerta ou ausência de risco agudo",
    },
    {
      field: "nextSessionFocus",
      label: "Foco da próxima sessão",
      rows: 2,
      placeholder: "Tópicos e encaminhamentos planejados para o próximo encontro",
    },
  ],
];

function RecordBadge({ record }: { readonly record: PsychologyRecordDto | null }) {
  if (record === null) {
    return (
      <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
        Novo registro
      </span>
    );
  }
  return <StatusBadge kind="record" status={record.status} />;
}

/** "Registro da sessão psicológica": the confidential session fields of the encounter. */
export function PsychologySessionForm({
  form,
  fieldErrors,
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
  const textField = (spec: TextFieldSpec) => {
    const value = form[spec.field];
    const missing = spec.requiredMessage !== undefined && value.trim().length === 0;
    return (
      <Field
        key={spec.field}
        label={spec.label}
        name={spec.field}
        error={missing ? spec.requiredMessage : undefined}
      >
        {(control) => (
          <textarea
            {...control}
            rows={spec.rows}
            aria-required={spec.requiredMessage !== undefined}
            disabled={isReadOnly}
            value={value}
            onChange={(event) => onFieldChange(spec.field, event.target.value)}
            placeholder={spec.placeholder}
          />
        )}
      </Field>
    );
  };
  const hasSummary = form.multidisciplinarySummary.trim().length > 0;

  return (
    <Panel title="Registro da sessão psicológica" actions={<RecordBadge record={currentRecord} />}>
      <p className="mb-4 text-sm text-neutral-600">
        Sigilo profissional garantido: conteúdo restrito ao psicólogo responsável.
      </p>

      {hasLoadError && !isLoadingData ? (
        <p className="text-sm text-neutral-600">
          Registro indisponível. Use &quot;Tentar novamente&quot; acima.
        </p>
      ) : isLoadingData ? (
        <LoadingState label="Carregando o registro da sessão" rows={5} />
      ) : (
        <Form onSubmit={onSubmit} errors={fieldErrors} className="space-y-4">
          {children}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-1">
              <Field label="Número da sessão" name="sessionNumber" hint="Entre 1 e 10000">
                {(control) => (
                  <input
                    {...control}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10000}
                    disabled={isReadOnly}
                    value={form.sessionNumber}
                    onChange={(event) => onFieldChange("sessionNumber", event.target.value)}
                  />
                )}
              </Field>
            </div>
            <div className="sm:col-span-3">{textField(DEMAND)}</div>
          </div>

          {textField(EVOLUTION)}

          {OPTIONAL_PAIRS.map(([left, right]) => (
            <div key={left.field} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {textField(left)}
              {textField(right)}
            </div>
          ))}

          <div className="border-t border-neutral-200 pt-3">
            <button
              type="button"
              aria-expanded={isSummaryExpanded}
              aria-controls="multidisciplinary-summary"
              onClick={onToggleSummary}
              className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-sm font-medium text-neutral-900 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
            >
              <span
                className={
                  isSummaryExpanded ? "rotate-90 transition-transform" : "transition-transform"
                }
              >
                <ChevronRightIcon />
              </span>
              <span className="flex-1">Síntese multiprofissional (opcional)</span>
              <span className="hidden text-xs font-normal text-neutral-600 sm:inline">
                {hasSummary ? "Preenchida" : "Resolução CFP nº 01/2009"}
              </span>
            </button>

            {isSummaryExpanded && (
              <div id="multidisciplinary-summary" className="mt-2 space-y-2 px-1">
                <Field
                  label="Síntese multiprofissional (opcional)"
                  name="multidisciplinarySummary"
                  hint="Preencha apenas se houver informação estritamente necessária à continuidade do cuidado multiprofissional. Nunca transcreva relatos íntimos ou conteúdos sigilosos da sessão neste quadro."
                >
                  {(control) => (
                    <textarea
                      {...control}
                      rows={3}
                      disabled={isReadOnly}
                      value={form.multidisciplinarySummary}
                      onChange={(event) =>
                        onFieldChange("multidisciplinarySummary", event.target.value)
                      }
                      placeholder="Deixe em branco para manter o registro 100% restrito"
                    />
                  )}
                </Field>
              </div>
            )}
          </div>

          {isSigned && currentRecord !== null && currentRecord.signedAt !== null && (
            <InlineAlert tone="success">
              <span className="tabular-nums">
                Assinado em {formatDateTimeBahia(currentRecord.signedAt).replace(", ", " às ")}
              </span>
            </InlineAlert>
          )}
        </Form>
      )}
    </Panel>
  );
}
