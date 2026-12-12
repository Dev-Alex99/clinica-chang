import { Form } from "@/components/ui/form";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { formatDateTimeBahia } from "./workspace-model";
import type { PsychologyRecordDto } from "./workspace-model";

export interface PsychologyAddendumsSectionProps {
  readonly addendums: PsychologyRecordDto["addendums"];
  readonly addendumReason: string;
  readonly addendumContent: string;
  readonly isSubmitting: boolean;
  readonly onReasonChange: (value: string) => void;
  readonly onContentChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

/** "Adendos sigilosos" of a signed session: the permanent complements and the form to add one. */
export function PsychologyAddendumsSection({
  addendums,
  addendumReason,
  addendumContent,
  isSubmitting,
  onReasonChange,
  onContentChange,
  onSubmit,
}: PsychologyAddendumsSectionProps) {
  return (
    <Panel title={`Adendos sigilosos (${addendums.length})`}>
      <p className="text-sm text-neutral-600">
        Complementações permanentes vinculadas ao registro assinado, protegidas por sigilo
        profissional.
      </p>

      {addendums.length > 0 && (
        <ul className="mt-3 divide-y divide-neutral-200 border-y border-neutral-200">
          {addendums.map((addendum) => (
            <li key={addendum.id} className="py-3">
              <p className="text-xs font-medium tabular-nums text-neutral-600">
                {formatDateTimeBahia(addendum.createdAt).replace(", ", " às ")}
              </p>
              {addendum.reason !== null && (
                <p className="mt-1 text-sm font-semibold text-neutral-900">
                  Motivo: {addendum.reason}
                </p>
              )}
              <p className="mt-1 max-w-prose whitespace-pre-wrap text-base text-neutral-900">
                {addendum.content}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Form onSubmit={onSubmit} className="mt-4 space-y-3">
        <h3 className="text-sm font-semibold text-neutral-900">Adicionar adendo sigiloso</h3>
        <Field label="Motivo do adendo (opcional)">
          {(control) => (
            <input
              {...control}
              name="addendumReason"
              type="text"
              value={addendumReason}
              onChange={(event) => onReasonChange(event.target.value)}
              placeholder="Ex.: complementação pós-sessão ou contato com familiar autorizado"
            />
          )}
        </Field>
        <Field
          label="Conteúdo do adendo (obrigatório)"
          error={addendumContent.trim().length === 0 ? "Informe o conteúdo do adendo." : undefined}
        >
          {(control) => (
            <textarea
              {...control}
              name="addendumContent"
              rows={3}
              required
              value={addendumContent}
              onChange={(event) => onContentChange(event.target.value)}
              placeholder="Escreva a complementação sigilosa"
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={isSubmitting}>
            Adicionar adendo sigiloso
          </Button>
        </div>
      </Form>
    </Panel>
  );
}
