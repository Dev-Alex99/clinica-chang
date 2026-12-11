"use client";

import { useId, useState } from "react";
import { parseSnippetTrigger } from "@/lib/templates/template-content";
import type { SoapSnippetSection } from "@/lib/templates/template-content";
import { createTemplateRequest } from "../templates/template-api";

interface SaveSnippetFormProps {
  readonly section: SoapSnippetSection;
  readonly text: string;
  readonly onCancel: () => void;
  /** Receives the confirmation to show. */
  readonly onSaved: (message: string) => void;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent";

/** Saves text selected in a SOAP field as a personal `SOAP_SNIPPET`. */
export function SaveSnippetForm({ section, text, onCancel, onSaved }: SaveSnippetFormProps) {
  const idPrefix = useId();
  const [title, setTitle] = useState("");
  const [trigger, setTrigger] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function handleSave(): Promise<void> {
    const cleanTitle = title.trim();
    if (cleanTitle.length === 0) {
      setError("Informe um nome para o trecho.");
      return;
    }
    const parsedTrigger = trigger.trim().length === 0 ? null : parseSnippetTrigger(trigger);
    if (parsedTrigger !== null && !parsedTrigger.ok) {
      setError(parsedTrigger.message);
      return;
    }
    const cleanTrigger = parsedTrigger?.trigger ?? null;
    setIsSaving(true);
    setError(null);
    const result = await createTemplateRequest({
      category: "SOAP_SNIPPET",
      title: cleanTitle,
      trigger: cleanTrigger,
      content: { section, text },
    });
    setIsSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onSaved(
      cleanTrigger === null
        ? `Trecho “${cleanTitle}” salvo. Use Ctrl+Espaço para inserir.`
        : `Trecho “${cleanTitle}” salvo. Digite .${cleanTrigger} e Tab para usar.`,
    );
  }

  return (
    <div className="mt-1.5 space-y-1.5 rounded-lg border border-primary-300 bg-neutral-50 p-2">
      <p className="line-clamp-2 text-[11px] text-neutral-900/75">“{text}”</p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${idPrefix}-title`}
            className="mb-0.5 block text-[11px] font-semibold text-neutral-900"
          >
            Nome do trecho
          </label>
          <input
            id={`${idPrefix}-title`}
            type="text"
            maxLength={160}
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-trigger`}
            className="mb-0.5 block text-[11px] font-semibold text-neutral-900"
          >
            Atalho (opcional)
          </label>
          <input
            id={`${idPrefix}-trigger`}
            type="text"
            maxLength={25}
            value={trigger}
            placeholder="ex.: exn"
            onChange={(event) => setTrigger(event.target.value)}
            className={INPUT_CLASS}
          />
        </div>
      </div>
      <p className="text-[11px] text-neutral-900/65">
        Modelos não devem conter dados de pacientes.
      </p>
      {error !== null && (
        <p role="alert" className="text-[11px] font-medium text-danger-800">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-neutral-300 px-2 py-0.5 text-[11px] font-semibold text-neutral-900"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            void handleSave();
          }}
          className="rounded-md bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white disabled:opacity-60"
        >
          {isSaving ? "Salvando..." : "Salvar trecho"}
        </button>
      </div>
    </div>
  );
}
