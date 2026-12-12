"use client";

import { Form } from "@/components/ui/form";
import { useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import { isCriticalInterpretation, labCriticalLimits } from "@/lib/clinical/lab-critical-values";
import { labUnitLabel } from "@/lib/clinical/lab-observation-codes";
import {
  interpretationArrow,
  interpretObservation,
} from "@/lib/clinical/lab-result-interpretation";
import { labUnitHint, labUnitWarning } from "@/lib/clinical/lab-unit-checks";
import type { ObservationInterpretation } from "@/lib/clinical/observation-codes";
import type {
  ExamResultAnalyteDto,
  ExamResultEntryDto,
  ExamResultValuePayload,
  ExamResultValuesPayload,
} from "./exam-result-entry-dto";
import { Button } from "@/components/ui/button";
import { CriticalBadge } from "@/components/ui/clinical-badges";
import { InlineAlert } from "@/components/ui/inline-alert";

/**
 * The lab result table (spec 04, D4): one row per analyte of the exam's panel, the value typed with
 * `Tab` from row to row, the unit and the reference range preloaded (editable behind "Editar faixas"),
 * and ↑/↓ as soon as a value leaves its range. Reception never sees it (OD10). The unit sits beside
 * the field and travels with the value, a value unusual for that unit needs a second "Confirmar e
 * salvar", and a panic value reads "Crítico" (ticket 21, L2/L3).
 */

interface RowState {
  readonly value: string;
  readonly valueCode: string;
  readonly low: string;
  readonly high: string;
}

/** `13,4` as the doctor types it; `null` for an empty field, `NaN` for text that is not a number. */
export function parsePtNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return /^-?\d+([.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(",", ".")) : Number.NaN;
}

/** A typed bound for display: `null` when empty or not a number. */
function numberOrNull(text: string): number | null {
  const parsed = parsePtNumber(text);
  return parsed === null || Number.isNaN(parsed) ? null : parsed;
}

function formatPtNumber(value: number | null): string {
  return value === null ? "" : String(value).replace(".", ",");
}

function initialRow(analyte: ExamResultAnalyteDto): RowState {
  const current = analyte.current;
  const low = current === null ? (analyte.defaultRange?.low ?? null) : current.referenceLow;
  const high = current === null ? (analyte.defaultRange?.high ?? null) : current.referenceHigh;
  return {
    value: formatPtNumber(current?.value ?? null),
    valueCode: current?.valueCode ?? "",
    low: formatPtNumber(low),
    high: formatPtNumber(high),
  };
}

function initialText(analyte: ExamResultAnalyteDto): string | null {
  return analyte.current === null
    ? (analyte.defaultRange?.text ?? null)
    : analyte.current.referenceText;
}

function rangeLabel(low: number | null, high: number | null): string {
  if (low !== null && high !== null) {
    return `${formatPtNumber(low)}–${formatPtNumber(high)}`;
  }
  if (high !== null) {
    return `≤ ${formatPtNumber(high)}`;
  }
  return low === null ? "—" : `≥ ${formatPtNumber(low)}`;
}

function interpretationOf(
  analyte: ExamResultAnalyteDto,
  row: RowState,
): ObservationInterpretation | null {
  const value = parsePtNumber(row.value);
  const low = parsePtNumber(row.low);
  const high = parsePtNumber(row.high);
  if (Number.isNaN(value) || Number.isNaN(low) || Number.isNaN(high)) {
    return null;
  }
  return interpretObservation({
    valueType: analyte.valueType,
    value,
    valueCode: row.valueCode === "" ? null : row.valueCode,
    referenceLow: low,
    referenceHigh: high,
    answers: analyte.answers,
    decimals: analyte.decimals,
    critical: labCriticalLimits(analyte.code),
  });
}

/** The unit warning of a typed quantity, `null` for anything else. */
function unitWarningOf(analyte: ExamResultAnalyteDto, row: RowState): string | null {
  const value = analyte.valueType === "QUANTITY" ? parsePtNumber(row.value) : null;
  return value === null || Number.isNaN(value) ? null : labUnitWarning(analyte.code, value);
}

function initialCollectedAt(entry: ExamResultEntryDto): string {
  const measured = entry.analytes.find((analyte) => analyte.current !== null)?.current?.measuredAt;
  return (
    entry.examOrder?.resultDate ??
    (measured === undefined ? getTodayBahiaDateString() : measured.slice(0, 10))
  );
}

interface ExamResultValuesTableProps {
  readonly entry: ExamResultEntryDto;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly onSubmit: (payload: ExamResultValuesPayload) => void;
  readonly onCancel: () => void;
}

export function ExamResultValuesTable({
  entry,
  isSaving,
  errorMessage,
  onSubmit,
  onCancel,
}: ExamResultValuesTableProps) {
  const idPrefix = useId();
  const byCode = useMemo(
    () => new Map(entry.analytes.map((analyte) => [analyte.code, analyte])),
    [entry],
  );
  const [codes, setCodes] = useState<readonly string[]>(() => [
    ...new Set([
      ...entry.panelCodes.filter((code) => byCode.has(code)),
      ...entry.analytes
        .filter((analyte) => analyte.current !== null)
        .map((analyte) => analyte.code),
    ]),
  ]);
  const [rows, setRows] = useState<ReadonlyMap<string, RowState>>(
    () => new Map(entry.analytes.map((analyte) => [analyte.code, initialRow(analyte)])),
  );
  const [collectedAt, setCollectedAt] = useState(() => initialCollectedAt(entry));
  const [editRanges, setEditRanges] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  /** The doctor was shown the unit warnings and the next submit saves anyway. */
  const [confirmingUnits, setConfirmingUnits] = useState(false);
  const valueRefs = useRef(new Map<string, HTMLInputElement | HTMLSelectElement>());

  const addable = entry.analytes.filter((analyte) => !codes.includes(analyte.code));
  const shownError = localError ?? errorMessage;

  function updateRow(code: string, change: Partial<RowState>): void {
    setLocalError(null);
    setConfirmingUnits(false);
    setRows((previous) => {
      const next = new Map(previous);
      const current = previous.get(code);
      if (current !== undefined) {
        next.set(code, { ...current, ...change });
      }
      return next;
    });
  }

  function bindValueRef(
    code: string,
  ): (element: HTMLInputElement | HTMLSelectElement | null) => void {
    return (element) => {
      if (element === null) {
        valueRefs.current.delete(code);
      } else {
        valueRefs.current.set(code, element);
      }
    };
  }

  function fail(code: string, message: string): void {
    setLocalError(message);
    valueRefs.current.get(code)?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const values: ExamResultValuePayload[] = [];
    const unitWarnings: { readonly code: string; readonly message: string }[] = [];
    for (const code of codes) {
      const analyte = byCode.get(code);
      const row = rows.get(code);
      if (analyte === undefined || row === undefined) {
        continue;
      }
      const value = parsePtNumber(row.value);
      const low = parsePtNumber(row.low);
      const high = parsePtNumber(row.high);
      if (Number.isNaN(value)) {
        fail(code, `${analyte.displayPt}: informe um número (ex.: 13,4).`);
        return;
      }
      if (Number.isNaN(low) || Number.isNaN(high)) {
        fail(code, `${analyte.displayPt}: faixa de referência inválida.`);
        return;
      }
      const filled = analyte.valueType === "CODED" ? row.valueCode !== "" : value !== null;
      if (!filled && analyte.current === null) {
        continue;
      }
      const warning = unitWarningOf(analyte, row);
      if (warning !== null) {
        unitWarnings.push({ code, message: `${analyte.displayPt}: ${warning}` });
      }
      const initial = initialRow(analyte);
      const sameRange = row.low === initial.low && row.high === initial.high;
      values.push({
        code,
        ...(analyte.valueType === "CODED"
          ? { valueCode: filled ? row.valueCode : null }
          : { value, unit: analyte.unit }),
        referenceLow: low,
        referenceHigh: high,
        referenceText: sameRange ? initialText(analyte) : null,
      });
    }
    if (values.length === 0) {
      setLocalError("Informe ao menos um valor.");
      return;
    }
    const [firstWarning] = unitWarnings;
    if (firstWarning !== undefined && !confirmingUnits) {
      setConfirmingUnits(true);
      fail(
        firstWarning.code,
        `Confira a unidade antes de salvar. ${unitWarnings.map((item) => item.message).join(" ")} Se o laudo confirma o valor, clique em "Confirmar e salvar".`,
      );
      return;
    }
    onSubmit({ collectedAt, values });
  }

  return (
    <Form
      onSubmit={handleSubmit}
      aria-labelledby={`${idPrefix}-title`}
      className="mt-2.5 space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-2.5"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h4 id={`${idPrefix}-title`} className="text-sm font-semibold text-neutral-900">
            Valores do resultado{entry.panel === null ? "" : ` — ${entry.panel.displayPt}`}
          </h4>
          <p className="text-xs text-neutral-700">
            Faixas de referência padrão de adultos: pendentes de validação clínica.
          </p>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-collected`}
            className="mb-0.5 block text-sm font-medium text-neutral-800"
          >
            Data da coleta
          </label>
          <input
            id={`${idPrefix}-collected`}
            type="date"
            required
            value={collectedAt}
            onChange={(event) => {
              setCollectedAt(event.target.value);
            }}
            className="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
      </div>

      {codes.length > 0 && (
        // A narrow sidebar scrolls the table sideways instead of squeezing it (spec 05, D6).
        <div
          role="region"
          aria-labelledby={`${idPrefix}-title`}
          tabIndex={0}
          className="-mx-1 overflow-x-auto px-1 focus-visible:outline-2 focus-visible:outline-accent-600"
        >
          <table className="w-full min-w-80 border-collapse text-sm text-neutral-900">
            <thead>
              <tr className="text-left text-xs text-neutral-700">
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Analito
                </th>
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Valor e unidade
                </th>
                <th scope="col" className="py-1 font-semibold">
                  Referência
                </th>
              </tr>
            </thead>
            <tbody>
              {codes.map((code, index) => {
                const analyte = byCode.get(code);
                const row = rows.get(code);
                if (analyte === undefined || row === undefined) {
                  return null;
                }
                const headerId = `${idPrefix}-${code}`;
                const unitId = `${headerId}-unit`;
                const warningId = `${headerId}-unit-warning`;
                const interpretation = interpretationOf(analyte, row);
                const arrow = interpretationArrow(interpretation);
                const unitWarning = unitWarningOf(analyte, row);
                const unitHint =
                  analyte.valueType === "QUANTITY" ? labUnitHint(analyte.code) : null;
                return (
                  <tr key={code} className="border-t border-neutral-100 align-top">
                    <th id={headerId} scope="row" className="py-1.5 pr-2 text-left font-medium">
                      {analyte.displayPt}
                    </th>
                    <td className="py-1 pr-2">
                      <div className="flex items-center gap-1">
                        {analyte.valueType === "CODED" ? (
                          <select
                            ref={bindValueRef(code)}
                            // Opening the table lands on the first value: the doctor types and `Tab`s on.
                            autoFocus={index === 0}
                            aria-labelledby={headerId}
                            value={row.valueCode}
                            onChange={(event) => {
                              updateRow(code, { valueCode: event.target.value });
                            }}
                            className="rounded-lg border border-neutral-200 bg-white px-1.5 py-1 text-xs"
                          >
                            <option value="">—</option>
                            {(analyte.answers ?? []).map((answer) => (
                              <option key={answer.code} value={answer.code}>
                                {answer.labelPt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            ref={bindValueRef(code)}
                            // Opening the table lands on the first value: the doctor types and `Tab`s on.
                            autoFocus={index === 0}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            enterKeyHint="next"
                            aria-labelledby={headerId}
                            aria-describedby={
                              unitWarning === null ? unitId : `${unitId} ${warningId}`
                            }
                            aria-invalid={Number.isNaN(parsePtNumber(row.value)) ? true : undefined}
                            value={row.value}
                            onChange={(event) => {
                              updateRow(code, { value: event.target.value });
                            }}
                            className="w-20 rounded-lg border border-neutral-200 bg-white px-1.5 py-1 text-right text-xs tabular-nums focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
                          />
                        )}
                        {analyte.valueType === "QUANTITY" && (
                          <span id={unitId} className="text-xs text-neutral-700">
                            {labUnitLabel(analyte.unit)}
                          </span>
                        )}
                        {isCriticalInterpretation(interpretation) && <CriticalBadge />}
                        {arrow !== null && (
                          <span className="font-bold text-warning-800">
                            <span aria-hidden="true">{arrow}</span>
                            <span className="sr-only">
                              {arrow === "↑" ? "Acima da referência" : "Abaixo da referência"}
                            </span>
                          </span>
                        )}
                        {arrow === null && interpretation === "ABNORMAL" && (
                          <span className="rounded-full border border-warning-300 bg-warning-50 px-1.5 text-xs font-semibold text-warning-900">
                            Alterado
                          </span>
                        )}
                      </div>
                      {unitWarning !== null && (
                        <p id={warningId} className="mt-0.5 text-xs font-medium text-warning-900">
                          {unitWarning}
                        </p>
                      )}
                      {unitHint !== null && (
                        <p className="mt-0.5 text-xs text-neutral-700">{unitHint}</p>
                      )}
                    </td>
                    <td className="py-1 tabular-nums text-neutral-900/70">
                      {editRanges && analyte.valueType === "QUANTITY" ? (
                        <span className="flex items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`${analyte.displayPt}: referência mínima`}
                            value={row.low}
                            onChange={(event) => {
                              updateRow(code, { low: event.target.value });
                            }}
                            className="w-14 rounded border border-neutral-200 bg-white px-1 py-0.5 text-right text-xs"
                          />
                          –
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`${analyte.displayPt}: referência máxima`}
                            value={row.high}
                            onChange={(event) => {
                              updateRow(code, { high: event.target.value });
                            }}
                            className="w-14 rounded border border-neutral-200 bg-white px-1 py-0.5 text-right text-xs"
                          />
                        </span>
                      ) : analyte.valueType === "QUANTITY" ? (
                        rangeLabel(numberOrNull(row.low), numberOrNull(row.high))
                      ) : (
                        (initialText(analyte) ?? "—")
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {addable.length > 0 && (
          <>
            <label htmlFor={`${idPrefix}-add`} className="text-sm font-medium text-neutral-800">
              Adicionar analito
            </label>
            <select
              id={`${idPrefix}-add`}
              value=""
              onChange={(event) => {
                const code = event.target.value;
                if (code !== "") {
                  setCodes((previous) => [...previous, code]);
                }
              }}
              className="rounded-lg border border-neutral-200 bg-white px-1.5 py-1 text-xs"
            >
              <option value="">Escolha…</option>
              {addable.map((analyte) => (
                <option key={analyte.code} value={analyte.code}>
                  {analyte.displayPt}
                </option>
              ))}
            </select>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={editRanges}
          onClick={() => {
            setEditRanges((previous) => !previous);
          }}
        >
          Editar faixas de referência
        </Button>
      </div>

      {shownError !== null && <InlineAlert tone="error">{shownError}</InlineAlert>}

      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="secondary" disabled={isSaving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button size="sm" variant="primary" type="submit" loading={isSaving}>
          {isSaving ? "Salvando..." : confirmingUnits ? "Confirmar e salvar" : "Salvar valores"}
        </Button>
      </div>
    </Form>
  );
}
