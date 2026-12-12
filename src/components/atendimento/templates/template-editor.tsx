"use client";

import { Form } from "@/components/ui/form";
import { useState } from "react";
import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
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
  const medications = category === "PRESCRIPTION" ? kitMedications(draft.content) : [];

  function renderField(spec: TemplateFieldSpec) {
    const value = readField(draft.content, spec);
    const update = (text: string) => {
      setDraft((prev) => ({ ...prev, content: writeField(prev.content, spec, text) }));
    };
    return (
      <Field key={spec.path.join(".")} label={spec.label}>
        {(control) =>
          spec.kind === "section" ? (
            <select
              {...control}
              value={value}
              onChange={(event) => {
                update(event.target.value);
              }}
            >
              {SOAP_SNIPPET_SECTIONS.map((section) => (
                <option key={section} value={section}>
                  {SECTION_LABELS[section]}
                </option>
              ))}
            </select>
          ) : spec.kind === "text" ? (
            <input
              {...control}
              type="text"
              value={value}
              onChange={(event) => {
                update(event.target.value);
              }}
            />
          ) : (
            <textarea
              {...control}
              rows={spec.kind === "lines" ? 4 : 3}
              value={value}
              onChange={(event) => {
                update(event.target.value);
              }}
            />
          )
        }
      </Field>
    );
  }

  return (
    <Form
      className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <Field label="Título do modelo">
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={160}
            required
            value={draft.title}
            onChange={(event) => {
              setDraft((prev) => ({ ...prev, title: event.target.value }));
            }}
          />
        )}
      </Field>
      {category === "SOAP_SNIPPET" && (
        <Field label="Atalho (opcional, ex.: ivas)">
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={25}
              value={draft.trigger ?? ""}
              onChange={(event) => {
                setDraft((prev) => ({ ...prev, trigger: event.target.value }));
              }}
            />
          )}
        </Field>
      )}
      {TEMPLATE_FIELDS[category].map(renderField)}
      {medications.length > 0 && (
        <div className="text-sm text-neutral-800">
          <p className="font-medium">Medicamentos do kit</p>
          <ul className="list-inside list-disc">
            {medications.map((medication, index) => (
              <li key={`${medication}-${index}`}>{medication}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-neutral-600">
            Para alterar os medicamentos, aplique o kit no atendimento, ajuste a receita e use
            “Editar” no modelo.
          </p>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancelar</Button>
        <Button type="submit" variant="primary" loading={isSaving}>
          {saveLabel}
        </Button>
      </div>
    </Form>
  );
}
