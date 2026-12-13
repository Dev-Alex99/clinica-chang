"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { z } from "zod";
import type { UltrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-definition";
import { personalTemplateContent } from "@/lib/clinical/ultrasound/report-edits";
import type { PersonalUltrasoundTemplate } from "@/lib/clinical/ultrasound/report-edits";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import {
  applicableTemplate,
  createTemplateRequest,
  fetchTemplates,
} from "../../templates/template-api";
import { USG_INPUT_CLASS } from "./ultrasound-fields";
import { ManageTemplatesLink } from "../../templates/manage-templates-link";

/** The part of a personal `ULTRASOUND_REPORT` template (spec 03) the report reads. */
const personalTemplateSchema = z.object({
  examTemplateKey: z.string().optional(),
  findings: z.array(z.string()).optional(),
  impression: z.string().optional(),
});

interface PersonalTemplateOption {
  readonly id: string;
  readonly title: string;
  readonly content: PersonalUltrasoundTemplate;
}

interface UltrasoundPersonalTemplatesProps {
  readonly definition: UltrasoundExamDefinition;
  readonly values: UltrasoundReportValues;
  readonly onApply: (template: PersonalUltrasoundTemplate, title: string) => void;
}

/**
 * The doctor's personal report templates that declare this exam type (`examTemplateKey`) or none
 * (spec 03): apply one over the definition, or save the current regions and impression as a new one.
 */
export function UltrasoundPersonalTemplates({
  definition,
  values,
  onApply,
}: UltrasoundPersonalTemplatesProps) {
  const titleId = useId();
  const [templates, setTemplates] = useState<readonly PersonalTemplateOption[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchTemplates("ULTRASOUND_REPORT");
    // Templates are a convenience: a failed load leaves the report usable.
    if (!result.ok) return;
    setTemplates(
      result.value.flatMap((item) => {
        const template = applicableTemplate(item);
        const content = personalTemplateSchema.safeParse(template?.content);
        if (template === null || !content.success) return [];
        // A spec-03 template declares no exam type: it is offered for every exam, and applies the
        // regions it names and its impression (review N29).
        const examKey = content.data.examTemplateKey;
        return examKey === undefined || examKey === definition.key
          ? [{ id: template.id, title: template.title, content: content.data }]
          : [];
      }),
    );
  }, [definition.key]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(): Promise<void> {
    const cleanTitle = title.trim();
    if (cleanTitle.length === 0) {
      setMessage("Informe um título para salvar o modelo.");
      return;
    }
    setIsSaving(true);
    const result = await createTemplateRequest({
      category: "ULTRASOUND_REPORT",
      title: cleanTitle,
      content: personalTemplateContent(definition, values),
    });
    setIsSaving(false);
    setMessage(result.ok ? `Modelo "${cleanTitle}" salvo nos seus favoritos.` : result.message);
    if (result.ok) {
      setTitle("");
      await load();
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 bg-primary-50/60 px-3.5 py-2.5">
      <span className="text-xs font-bold text-neutral-900">Meus modelos deste exame:</span>
      {templates.length === 0 && <span className="text-xs text-neutral-900/70">nenhum ainda.</span>}
      {templates.map((template) => (
        <button
          key={template.id}
          type="button"
          onClick={() => {
            onApply(template.content, template.title);
          }}
          className="rounded-lg border border-primary-300 bg-white px-3 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-600 hover:text-white"
        >
          {template.title}
        </button>
      ))}
      <span className="self-center">
        <ManageTemplatesLink />
      </span>
      <div className="ms-auto flex items-end gap-1.5">
        <div className="flex flex-col gap-0.5">
          <label htmlFor={titleId} className="text-xs font-semibold text-neutral-900">
            Título do novo modelo
          </label>
          <input
            id={titleId}
            type="text"
            value={title}
            maxLength={120}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
            className={USG_INPUT_CLASS}
          />
        </div>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            void save();
          }}
          className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
        >
          Salvar como meu modelo
        </button>
      </div>
      {message !== null && (
        <p role="status" className="w-full text-xs text-neutral-900">
          {message}
        </p>
      )}
    </div>
  );
}
