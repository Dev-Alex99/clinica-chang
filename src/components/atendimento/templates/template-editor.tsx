"use client";

import { useId, useState } from "react";
import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { SOAP_SNIPPET_SECTIONS } from "@/lib/templates/template-content";
import type { SoapSnippetSection } from "@/lib/templates/template-content";
import { TEMPLATE_FIELDS, kitMedications, readField, writeField } from "./template-fields";
import type { TemplateFieldSpec } from "./template-fields";

const SECTION_LABELS: Readonly<Record<SoapSnippetSection, string>> = {
  S: "S — Subjetivo",
  O: "O — Objetivo",
  A: "A — Avaliação",
  P: "P — Plano",
  ANY: "Qualquer seção",
};

export interface TemplateDraft {
  readonly title: string;
  readonly trigger: string | null;
  readonly content: Readonly<Record<string, unknown>>;
}

interface TemplateEditorProps {
  readonly category: ClinicalTemplateCategory;
  readonly initial: TemplateDraft;
  readonly saveLabel: string;
  readonly isSaving: boolean;
  readonly onSave: (draft: TemplateDraft) => void;
  readonly onCancel: () => void;
}

const inputClass =
  "w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]";

/** Inline form of one template: title, shortcut (snippets) and the category's fields. */
export function TemplateEditor({
  category,
  initial,
  saveLabel,
  isSaving,
  onSave,
  onCancel,
}: TemplateEditorProps) {
  const [draft, setDraft] = useState<TemplateDraft>(initial);
  const idPrefix = useId();
  const medications = category === "PRESCRIPTION" ? kitMedications(draft.content) : [];

  function renderField(spec: TemplateFieldSpec) {
    const id = `${idPrefix}-${spec.path.join("-")}`;
    const value = readField(draft.content, spec);
    const update = (text: string) => {
      setDraft((prev) => ({ ...prev, content: writeField(prev.content, spec, text) }));
    };
    return (
      <div key={id} className="space-y-1">
        <label htmlFor={id} className="block text-xs font-semibold text-[#263547]">
          {spec.label}
        </label>
        {spec.kind === "section" ? (
          <select
            id={id}
            value={value}
            onChange={(event) => {
              update(event.target.value);
            }}
            className={inputClass}
          >
            {SOAP_SNIPPET_SECTIONS.map((section) => (
              <option key={section} value={section}>
                {SECTION_LABELS[section]}
              </option>
            ))}
          </select>
        ) : spec.kind === "text" ? (
          <input
            id={id}
            type="text"
            value={value}
            onChange={(event) => {
              update(event.target.value);
            }}
            className={inputClass}
          />
        ) : (
          <textarea
            id={id}
            rows={spec.kind === "lines" ? 4 : 3}
            value={value}
            onChange={(event) => {
              update(event.target.value);
            }}
            className={inputClass}
          />
        )}
      </div>
    );
  }

  return (
    <form
      className="space-y-2.5 rounded-xl border border-[#9ED8DF] bg-[#F4FAFB] p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-title`} className="block text-xs font-semibold text-[#263547]">
          Título do modelo
        </label>
        <input
          id={`${idPrefix}-title`}
          type="text"
          maxLength={160}
          required
          value={draft.title}
          onChange={(event) => {
            setDraft((prev) => ({ ...prev, title: event.target.value }));
          }}
          className={inputClass}
        />
      </div>
      {category === "SOAP_SNIPPET" && (
        <div className="space-y-1">
          <label
            htmlFor={`${idPrefix}-trigger`}
            className="block text-xs font-semibold text-[#263547]"
          >
            Atalho (opcional, ex.: ivas)
          </label>
          <input
            id={`${idPrefix}-trigger`}
            type="text"
            maxLength={25}
            value={draft.trigger ?? ""}
            onChange={(event) => {
              setDraft((prev) => ({ ...prev, trigger: event.target.value }));
            }}
            className={inputClass}
          />
        </div>
      )}
      {TEMPLATE_FIELDS[category].map(renderField)}
      {medications.length > 0 && (
        <div className="text-xs text-[#263547]">
          <p className="font-semibold">Medicamentos do kit</p>
          <ul className="list-inside list-disc">
            {medications.map((medication, index) => (
              <li key={`${medication}-${index}`}>{medication}</li>
            ))}
          </ul>
          <p className="mt-1 text-[#263547]/70">
            Para alterar os medicamentos, aplique o kit no atendimento, ajuste a receita e use
            “Editar” no modelo.
          </p>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-[#263547] hover:bg-slate-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isSaving}
          className="rounded-lg bg-[#1E7A84] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
        >
          {isSaving ? "Salvando..." : saveLabel}
        </button>
      </div>
    </form>
  );
}
