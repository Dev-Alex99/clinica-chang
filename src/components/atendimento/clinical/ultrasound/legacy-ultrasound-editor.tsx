"use client";

import { useId, useState } from "react";
import type { SpecialtyPayload, UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { RequiredMark } from "@/components/ui/field";

const INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent";
const LABEL_CLASS = "mb-1 block text-xs font-semibold text-neutral-900";

type OptionalTextField =
  "clinicalIndication" | "equipment" | "probe" | "conclusion" | "recommendations";

interface LegacyUltrasoundEditorProps {
  readonly payload: UltrassonografiaPayload;
  readonly onChange: (next: SpecialtyPayload) => void;
}

/**
 * The editor of a USG v1 draft (spec 04, D5: a draft of an earlier version opens with its
 * version), so a laudo started before the deploy is finished as it was begun. No new record is
 * created in v1; this only keeps the fields of the version the draft already has.
 */
export function LegacyUltrasoundEditor({ payload, onChange }: LegacyUltrasoundEditorProps) {
  const idPrefix = useId();
  const [newRegion, setNewRegion] = useState("");
  const [newDescription, setNewDescription] = useState("");

  function setOptional(field: OptionalTextField, value: string): void {
    onChange({ ...payload, [field]: value.trim().length === 0 ? null : value });
  }

  function updateFinding(index: number, field: "region" | "description", value: string): void {
    onChange({
      ...payload,
      findingsByRegion: payload.findingsByRegion.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    });
  }

  function addFinding(): void {
    const region = newRegion.trim();
    const description = newDescription.trim();
    if (region.length === 0 || description.length === 0) {
      return;
    }
    onChange({
      ...payload,
      findingsByRegion: [...payload.findingsByRegion, { region, description }],
    });
    setNewRegion("");
    setNewDescription("");
  }

  function textInput(field: OptionalTextField, label: string) {
    const id = `${idPrefix}-${field}`;
    return (
      <div>
        <label htmlFor={id} className={LABEL_CLASS}>
          {label}
        </label>
        <input
          id={id}
          type="text"
          value={payload[field] ?? ""}
          onChange={(event) => {
            setOptional(field, event.target.value);
          }}
          className={INPUT_CLASS}
        />
      </div>
    );
  }

  function textArea(field: OptionalTextField, label: string) {
    const id = `${idPrefix}-${field}`;
    return (
      <div>
        <label htmlFor={id} className={LABEL_CLASS}>
          {label}
        </label>
        <textarea
          id={id}
          rows={3}
          value={payload[field] ?? ""}
          onChange={(event) => {
            setOptional(field, event.target.value);
          }}
          className={INPUT_CLASS}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-exam-type`} className={LABEL_CLASS}>
            Tipo de exame
            <RequiredMark />
          </label>
          <input
            id={`${idPrefix}-exam-type`}
            type="text"
            value={payload.examType}
            onChange={(event) => {
              onChange({ ...payload, examType: event.target.value });
            }}
            className={INPUT_CLASS}
          />
        </div>
        {textInput("clinicalIndication", "Indicação clínica")}
        {textInput("equipment", "Equipamento")}
        {textInput("probe", "Transdutor")}
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-primary-700">
          Achados por região anatômica
        </legend>
        {payload.findingsByRegion.map((item, index) => {
          const number = index + 1;
          return (
            <div
              key={`finding-${String(index)}`}
              className="grid gap-2 rounded-lg border border-neutral-200 bg-neutral-50/60 p-3 sm:grid-cols-12"
            >
              <input
                type="text"
                aria-label={`Região do achado ${String(number)}`}
                value={item.region}
                onChange={(event) => {
                  updateFinding(index, "region", event.target.value);
                }}
                className={`${INPUT_CLASS} sm:col-span-3`}
              />
              <textarea
                rows={2}
                aria-label={`Descrição do achado ${String(number)}`}
                value={item.description}
                onChange={(event) => {
                  updateFinding(index, "description", event.target.value);
                }}
                className={`${INPUT_CLASS} sm:col-span-7`}
              />
              <button
                type="button"
                aria-label={`Remover achado ${String(number)}`}
                onClick={() => {
                  onChange({
                    ...payload,
                    findingsByRegion: payload.findingsByRegion.filter((_, idx) => idx !== index),
                  });
                }}
                className="self-start rounded-md border border-danger-200 bg-white px-2 py-1 text-xs font-semibold text-danger-700 hover:bg-danger-50 sm:col-span-2"
              >
                Remover
              </button>
            </div>
          );
        })}
        <div className="grid gap-2 rounded-lg border border-dashed border-primary-300 bg-white p-3 sm:grid-cols-12">
          <input
            type="text"
            aria-label="Nova região"
            placeholder="Nova região (ex.: Fígado)"
            value={newRegion}
            onChange={(event) => {
              setNewRegion(event.target.value);
            }}
            className={`${INPUT_CLASS} sm:col-span-3`}
          />
          <input
            type="text"
            aria-label="Descrição do novo achado"
            placeholder="Descrição do achado"
            value={newDescription}
            onChange={(event) => {
              setNewDescription(event.target.value);
            }}
            className={`${INPUT_CLASS} sm:col-span-7`}
          />
          <button
            type="button"
            onClick={addFinding}
            className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 sm:col-span-2"
          >
            Adicionar achado
          </button>
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        {textArea("conclusion", "Conclusão / Impressão diagnóstica")}
        {textArea("recommendations", "Recomendações")}
      </div>
    </div>
  );
}
