"use client";

import { useState } from "react";

function parsePositiveFloat(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (normalized.length === 0) {
    return null;
  }
  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

export interface PediatricDoseCalculatorProps {
  readonly initialWeightKg?: number | null;
  /**
   * Reads the patient's last recorded weight (spec 04, D6) when the calculator opens without one
   * from this consultation; called at most once.
   */
  readonly loadLatestWeightKg?: () => Promise<number | null>;
}

export function PediatricDoseCalculator({
  initialWeightKg = null,
  loadLatestWeightKg,
}: PediatricDoseCalculatorProps) {
  const [requestedLatestWeight, setRequestedLatestWeight] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [weightInput, setWeightInput] = useState(
    initialWeightKg !== null && initialWeightKg > 0 ? String(initialWeightKg) : "",
  );
  const [doseMgKgDayInput, setDoseMgKgDayInput] = useState("");
  const [concentrationInput, setConcentrationInput] = useState("");
  const [divisionsInput, setDivisionsInput] = useState("3");

  const effectiveWeight =
    weightInput.trim().length > 0
      ? parsePositiveFloat(weightInput)
      : initialWeightKg !== null && initialWeightKg > 0
        ? initialWeightKg
        : null;
  const doseMgKgDay = parsePositiveFloat(doseMgKgDayInput);
  const concentrationMgMl = parsePositiveFloat(concentrationInput);
  const divisions = parsePositiveFloat(divisionsInput);

  let mlPerDose: number | null = null;
  let mgPerDose: number | null = null;
  let totalDailyMg: number | null = null;

  if (
    effectiveWeight !== null &&
    doseMgKgDay !== null &&
    concentrationMgMl !== null &&
    divisions !== null
  ) {
    totalDailyMg = effectiveWeight * doseMgKgDay;
    mgPerDose = totalDailyMg / divisions;
    mlPerDose = mgPerDose / concentrationMgMl;
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50/80">
      <button
        type="button"
        onClick={() => {
          setIsOpen((prev) => {
            const next = !prev;
            if (
              next &&
              weightInput.trim().length === 0 &&
              initialWeightKg !== null &&
              initialWeightKg > 0
            ) {
              setWeightInput(String(initialWeightKg));
            }
            return next;
          });
          const hasWeight =
            weightInput.trim().length > 0 || (initialWeightKg !== null && initialWeightKg > 0);
          if (!isOpen && !hasWeight && !requestedLatestWeight && loadLatestWeightKg !== undefined) {
            setRequestedLatestWeight(true);
            void loadLatestWeightKg()
              .then((latest) => {
                if (latest !== null)
                  setWeightInput((current) =>
                    current.trim().length === 0 ? String(latest) : current,
                  );
              })
              .catch(() => undefined);
          }
        }}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-primary-700 transition-colors hover:text-neutral-900"
      >
        <span className="inline-flex items-center gap-1.5">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5 shrink-0"
          >
            <rect width="16" height="20" x="4" y="2" rx="2" />
            <line x1="8" x2="16" y1="6" y2="6" />
            <line x1="16" x2="16" y1="14" y2="18" />
            <path d="M8 10h.01" />
            <path d="M12 10h.01" />
            <path d="M16 10h.01" />
            <path d="M8 14h.01" />
            <path d="M12 14h.01" />
            <path d="M8 18h.01" />
            <path d="M12 18h.01" />
          </svg>
          <span>Calculadora de Dose Pediátrica</span>
        </span>
        <span className="text-[11px] font-medium text-neutral-900/70">
          {isOpen ? "Recolher" : "Abrir"}
        </span>
      </button>

      {isOpen && (
        <div className="space-y-2.5 border-t border-neutral-200 px-3 py-2.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <label
                htmlFor="ped-calc-weight"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Peso (kg)
              </label>
              <input
                id="ped-calc-weight"
                type="number"
                min={0.5}
                max={200}
                step="0.1"
                value={weightInput}
                onChange={(event) => {
                  setWeightInput(event.target.value);
                }}
                placeholder="15"
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-dose"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Dose (mg/kg/dia)
              </label>
              <input
                id="ped-calc-dose"
                type="number"
                min={0.1}
                max={2000}
                step="0.5"
                value={doseMgKgDayInput}
                onChange={(event) => {
                  setDoseMgKgDayInput(event.target.value);
                }}
                placeholder="50"
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-conc"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Concentração (mg/mL)
              </label>
              <input
                id="ped-calc-conc"
                type="number"
                min={0.1}
                max={2000}
                step="0.5"
                value={concentrationInput}
                onChange={(event) => {
                  setConcentrationInput(event.target.value);
                }}
                placeholder="50"
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-div"
                className="mb-1 block text-[11px] font-semibold text-neutral-900"
              >
                Divisões/dia
              </label>
              <input
                id="ped-calc-div"
                type="number"
                min={1}
                max={12}
                step="1"
                value={divisionsInput}
                onChange={(event) => {
                  setDivisionsInput(event.target.value);
                }}
                placeholder="3"
                className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </div>

          {mlPerDose !== null && mgPerDose !== null && totalDailyMg !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-300 bg-primary-50 px-3 py-2 text-xs text-neutral-900">
              <div className="flex items-baseline gap-1.5">
                <span className="font-semibold text-primary-700">Por tomada:</span>
                <span className="text-sm font-bold tabular-nums text-neutral-900">
                  {mlPerDose.toLocaleString("pt-BR", {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 2,
                  })}{" "}
                  mL
                </span>
                <span className="text-[11px] tabular-nums text-neutral-900/75">
                  (
                  {mgPerDose.toLocaleString("pt-BR", {
                    maximumFractionDigits: 1,
                  })}{" "}
                  mg)
                </span>
              </div>
              <span className="text-[11px] tabular-nums text-neutral-900/80">
                Total diário:{" "}
                <strong>
                  {totalDailyMg.toLocaleString("pt-BR", {
                    maximumFractionDigits: 1,
                  })}{" "}
                  mg/dia
                </strong>
              </span>
            </div>
          ) : (
            <p className="text-[11px] text-neutral-900/65">
              Informe peso, dose, concentração e tomadas por dia para calcular o volume em mL.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
