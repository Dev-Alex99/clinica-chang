"use client";

import { useId, useState } from "react";
import {
  ANTIHISTAMINE_SUSPENSION_ANSWERS,
  PRICK_ALLERGEN_MAX_LENGTH,
  PRICK_MAX_MM,
  prickResultInterpretation,
  prickTestWarningsPt,
} from "@/lib/clinical/prick-test";
import type {
  AntihistamineSuspension,
  PrickInterpretation,
  PrickTest,
  PrickTestResultV2,
} from "@/lib/clinical/prick-test";
import { PRICK_TEST_PANEL_KEYS, PRICK_TEST_PANELS } from "@/lib/clinical/prick-test-panels";
import type { PrickTestPanelKey } from "@/lib/clinical/prick-test-panels";

const EMPTY_PRICK_TEST: PrickTest = {
  panelKey: "CUSTOM",
  antihistamineSuspended: "UNKNOWN",
  positiveControlMm: null,
  negativeControlMm: null,
  results: [],
};

const ANTIHISTAMINE_LABELS: Readonly<Record<AntihistamineSuspension, string>> = {
  YES: "Sim",
  NO: "Não",
  UNKNOWN: "Não sabe",
};

const INTERPRETATION_LABELS: Readonly<Record<PrickInterpretation, string>> = {
  POSITIVE: "Positivo",
  NEGATIVE: "Negativo",
  EQUIVOCAL: "Duvidoso",
  NOT_INTERPRETABLE: "Não interpretável",
};

const INTERPRETATION_CLASSES: Readonly<Record<PrickInterpretation, string>> = {
  POSITIVE: "bg-danger-100 text-danger-800",
  NEGATIVE: "bg-success-100 text-success-800",
  EQUIVOCAL: "bg-warning-100 text-warning-900",
  NOT_INTERPRETABLE: "bg-neutral-200 text-neutral-800",
};

const MM_INPUT_CLASS =
  "w-20 rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:bg-neutral-50 aria-[invalid=true]:border-danger-500";
const LEGEND_CLASS = "mb-1 text-[11px] font-semibold text-neutral-900";

function sameAllergen(a: string, b: string): boolean {
  return a.toLocaleLowerCase("pt-BR") === b.toLocaleLowerCase("pt-BR");
}

function isMeasured(result: PrickTestResultV2): boolean {
  return result.whealMm !== null || result.erythemaMm !== null || result.interpretation !== null;
}

/**
 * Choosing a panel keeps the rows already read, drops the untouched ones and adds the panel's
 * allergens the grid does not have yet.
 */
function withPanel(prickTest: PrickTest, panelKey: PrickTestPanelKey): PrickTest {
  const kept = prickTest.results.filter(isMeasured);
  const added = PRICK_TEST_PANELS[panelKey].allergens
    .filter((allergen) => !kept.some((result) => sameAllergen(result.allergen, allergen)))
    .map((allergen): PrickTestResultV2 => ({
      allergen,
      whealMm: null,
      erythemaMm: null,
      interpretation: null,
    }));
  return { ...prickTest, panelKey, results: [...kept, ...added] };
}

/** A diameter in mm, typed with a comma or a dot; empty is `null`. */
function parseMillimetres(text: string): number | null | undefined {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 && value <= PRICK_MAX_MM ? value : undefined;
}

interface MillimetreInputProps {
  readonly id?: string;
  readonly ariaLabel?: string;
  readonly value: number | null;
  readonly disabled: boolean;
  readonly onChange: (value: number | null) => void;
}

/** Keeps the text being typed ("3," on the way to "3,5") and reports only valid diameters. */
function MillimetreInput({ id, ariaLabel, value, disabled, onChange }: MillimetreInputProps) {
  const [text, setText] = useState(value === null ? "" : String(value).replace(".", ","));
  const parsed = parseMillimetres(text);
  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      enterKeyHint="next"
      aria-label={ariaLabel}
      aria-invalid={parsed === undefined}
      disabled={disabled}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const next = parseMillimetres(event.target.value);
        if (next !== undefined && next !== value) {
          onChange(next);
        }
      }}
      className={MM_INPUT_CLASS}
    />
  );
}

interface PrickTestSectionProps {
  readonly prickTest: PrickTest | null;
  readonly disabled: boolean;
  readonly onChange: (next: PrickTest) => void;
}

/**
 * Prick test 2.0 (spec 04, D7): panel, antihistamine suspension, controls and one row per
 * allergen with wheal, erythema and the calculated interpretation, which the doctor may mark
 * Duvidoso. The 3 mm threshold and the antihistamine warning are pending clinical validation.
 */
export function PrickTestSection({ prickTest, disabled, onChange }: PrickTestSectionProps) {
  const fieldId = useId();
  const [allergenInput, setAllergenInput] = useState("");
  const current = prickTest ?? EMPTY_PRICK_TEST;
  const warnings = prickTestWarningsPt(prickTest);

  function updateResult(index: number, patch: Partial<PrickTestResultV2>): void {
    onChange({
      ...current,
      results: current.results.map((result, position) =>
        position === index ? { ...result, ...patch } : result,
      ),
    });
  }

  function handleAddAllergen(): void {
    const allergen = allergenInput.trim();
    if (
      allergen.length === 0 ||
      current.results.some((result) => sameAllergen(result.allergen, allergen))
    ) {
      return;
    }
    onChange({
      ...current,
      results: [
        ...current.results,
        { allergen, whealMm: null, erythemaMm: null, interpretation: null },
      ],
    });
    setAllergenInput("");
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <fieldset disabled={disabled}>
          <legend className={LEGEND_CLASS}>Painel</legend>
          <div className="flex flex-wrap gap-3">
            {PRICK_TEST_PANEL_KEYS.map((panelKey) => (
              <label
                key={panelKey}
                className="inline-flex items-center gap-1.5 text-xs text-neutral-900"
              >
                <input
                  type="radio"
                  name={`${fieldId}-panel`}
                  checked={prickTest !== null && prickTest.panelKey === panelKey}
                  onChange={() => {
                    onChange(withPanel(current, panelKey));
                  }}
                  className="h-4 w-4 accent-primary-600"
                />
                {PRICK_TEST_PANELS[panelKey].labelPt}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend className={LEGEND_CLASS}>Suspendeu os anti-histamínicos?</legend>
          <div className="flex flex-wrap gap-3">
            {ANTIHISTAMINE_SUSPENSION_ANSWERS.map((answer) => (
              <label
                key={answer}
                className="inline-flex items-center gap-1.5 text-xs text-neutral-900"
              >
                <input
                  type="radio"
                  name={`${fieldId}-antihistamine`}
                  checked={prickTest !== null && prickTest.antihistamineSuspended === answer}
                  onChange={() => {
                    onChange({ ...current, antihistamineSuspended: answer });
                  }}
                  className="h-4 w-4 accent-primary-600"
                />
                {ANTIHISTAMINE_LABELS[answer]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div role="status" className="space-y-1">
        {warnings.map((warning) => (
          <p
            key={warning}
            className="rounded-lg border border-warning-300 bg-warning-50 px-3 py-1.5 text-xs font-medium text-warning-900"
          >
            {warning}
          </p>
        ))}
      </div>

      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor={`${fieldId}-positive`} className={`block ${LEGEND_CLASS}`}>
            Controle positivo — histamina (mm)
          </label>
          <MillimetreInput
            id={`${fieldId}-positive`}
            value={current.positiveControlMm}
            disabled={disabled}
            onChange={(positiveControlMm) => {
              onChange({ ...current, positiveControlMm });
            }}
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-negative`} className={`block ${LEGEND_CLASS}`}>
            Controle negativo — solução salina (mm)
          </label>
          <MillimetreInput
            id={`${fieldId}-negative`}
            value={current.negativeControlMm}
            disabled={disabled}
            onChange={(negativeControlMm) => {
              onChange({ ...current, negativeControlMm });
            }}
          />
        </div>
      </div>
      <p className="text-[11px] text-neutral-500">
        Os controles são obrigatórios para assinar quando há resultados. Positivo: pápula ≥ 3 mm
        acima do controle negativo (pendente de validação clínica).
      </p>

      {current.results.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-neutral-200">
          <table className="min-w-full divide-y divide-neutral-100 text-left text-xs">
            <caption className="sr-only">Resultados do prick test</caption>
            <thead className="bg-neutral-50 text-neutral-900">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Alérgeno
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Pápula (mm)
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Eritema (mm)
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Interpretação
                </th>
                {!disabled && (
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    Ação
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white">
              {current.results.map((result, index) => {
                const interpretation = prickResultInterpretation(result, current);
                return (
                  <tr key={result.allergen}>
                    <th scope="row" className="px-3 py-1.5 font-medium text-neutral-900">
                      {result.allergen}
                    </th>
                    <td className="px-3 py-1.5">
                      <MillimetreInput
                        ariaLabel={`Pápula de ${result.allergen} (mm)`}
                        value={result.whealMm}
                        disabled={disabled}
                        onChange={(whealMm) => {
                          updateResult(index, { whealMm });
                        }}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <MillimetreInput
                        ariaLabel={`Eritema de ${result.allergen} (mm)`}
                        value={result.erythemaMm}
                        disabled={disabled}
                        onChange={(erythemaMm) => {
                          updateResult(index, { erythemaMm });
                        }}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {interpretation === null ? (
                          <span className="text-neutral-500">—</span>
                        ) : (
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${INTERPRETATION_CLASSES[interpretation]}`}
                          >
                            {INTERPRETATION_LABELS[interpretation]}
                          </span>
                        )}
                        <label className="inline-flex items-center gap-1 text-[11px] text-neutral-900">
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={result.interpretation === "EQUIVOCAL"}
                            onChange={(event) => {
                              updateResult(index, {
                                interpretation: event.target.checked ? "EQUIVOCAL" : null,
                              });
                            }}
                            className="h-3.5 w-3.5 accent-primary-600"
                          />
                          <span>
                            Marcar <span className="sr-only">{result.allergen}</span> como duvidoso
                          </span>
                        </label>
                      </div>
                    </td>
                    {!disabled && (
                      <td className="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          aria-label={`Remover ${result.allergen}`}
                          onClick={() => {
                            onChange({
                              ...current,
                              results: current.results.filter((_, position) => position !== index),
                            });
                          }}
                          className="text-xs font-semibold text-danger-700 hover:underline"
                        >
                          Remover
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-neutral-500">
          Escolha um painel ou adicione alérgenos ao prick test.
        </p>
      )}

      {!disabled && (
        <div className="flex gap-2">
          <label htmlFor={`${fieldId}-allergen`} className="sr-only">
            Novo alérgeno
          </label>
          <input
            id={`${fieldId}-allergen`}
            type="text"
            maxLength={PRICK_ALLERGEN_MAX_LENGTH}
            value={allergenInput}
            onChange={(event) => {
              setAllergenInput(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== "Enter") return;
              event.preventDefault();
              handleAddAllergen();
            }}
            placeholder="Alérgeno (ex.: Dermatophagoides farinae)"
            className="flex-1 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900"
          />
          <button
            type="button"
            onClick={handleAddAllergen}
            className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-semibold text-white hover:bg-primary-700"
          >
            + Alérgeno
          </button>
        </div>
      )}
    </div>
  );
}
