import type { FormEvent } from "react";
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

/** "Adendos Sigilosos" of a signed session: the permanent complements and the form to add one. */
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
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs">
      <h2 className="text-base font-bold text-neutral-900">
        Adendos Sigilosos (<span className="tabular-nums">{addendums.length}</span>)
      </h2>
      <p className="mt-0.5 text-xs text-neutral-500">
        Complementações permanentes vinculadas ao registro assinado, protegidas por sigilo
        profissional.
      </p>

      {addendums.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {addendums.map((addendum) => (
            <li
              key={addendum.id}
              className="rounded-xl border border-neutral-200 bg-neutral-50 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                <span className="font-semibold tabular-nums text-primary-700">
                  {formatDateTimeBahia(addendum.createdAt).replace(", ", " às ")}
                </span>
              </div>
              {addendum.reason !== null && (
                <p className="mt-1 text-xs font-semibold text-neutral-900">
                  Motivo: {addendum.reason}
                </p>
              )}
              <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-900">
                {addendum.content}
              </p>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onSubmit} className="mt-4 space-y-3 border-t border-neutral-100 pt-3.5">
        <h3 className="text-sm font-semibold text-neutral-900">Adicionar Adendo Sigiloso</h3>
        <div>
          <label htmlFor="addendumReason" className="block text-xs font-semibold text-neutral-900">
            Motivo do Adendo (opcional)
          </label>
          <input
            id="addendumReason"
            type="text"
            value={addendumReason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="Ex.: Complementação pós-sessão ou contato com familiar autorizado"
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>
        <div>
          <label htmlFor="addendumContent" className="block text-xs font-semibold text-neutral-900">
            Conteúdo do Adendo <span className="text-danger-600">*</span>
          </label>
          <textarea
            id="addendumContent"
            rows={3}
            required
            value={addendumContent}
            onChange={(e) => onContentChange(e.target.value)}
            placeholder="Escreva a complementação sigilosa..."
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex min-h-9 items-center rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-60"
          >
            {isSubmitting ? "Registrando..." : "Adicionar Adendo Sigiloso"}
          </button>
        </div>
      </form>
    </section>
  );
}
