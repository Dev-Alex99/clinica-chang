"use client";

import { useState } from "react";

interface GestationalAgeResult {
  readonly weeks: number;
  readonly days: number;
  readonly dppFormatted: string;
  readonly dumFormatted: string;
}

function parseIsoDateLocal(isoDate: string): Date | null {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return null;
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatDatePtBr(date: Date): string {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

function computeGestationalAge(dumIso: string): {
  readonly result: GestationalAgeResult | null;
  readonly error: string | null;
} {
  if (dumIso.trim().length === 0) {
    return { result: null, error: null };
  }

  const dumDate = parseIsoDateLocal(dumIso);
  if (dumDate === null) {
    return { result: null, error: "Data da DUM inválida." };
  }

  const now = new Date();
  const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const msPerDay = 24 * 60 * 60 * 1000;
  const diffDays = Math.round((todayNoon.getTime() - dumDate.getTime()) / msPerDay);

  if (diffDays < 0) {
    return { result: null, error: "A DUM não pode ser futura." };
  }
  if (diffDays > 308) {
    return { result: null, error: "DUM acima de 44 semanas. Verifique a data." };
  }

  const weeks = Math.floor(diffDays / 7);
  const days = diffDays % 7;

  // Regra de Naegele: DUM + 280 dias (+7 dias, -3 meses, +1 ano)
  const dppDate = new Date(dumDate.getTime() + 280 * msPerDay);

  return {
    result: {
      weeks,
      days,
      dppFormatted: formatDatePtBr(dppDate),
      dumFormatted: formatDatePtBr(dumDate),
    },
    error: null,
  };
}

export interface GestationalAgeCalculatorProps {
  readonly onInsert?: (summary: string) => void;
  readonly disabled?: boolean;
}

export function GestationalAgeCalculator({
  onInsert,
  disabled = false,
}: GestationalAgeCalculatorProps) {
  const [dum, setDum] = useState("");
  const { result, error } = computeGestationalAge(dum);

  function handleInsert(): void {
    if (result === null || onInsert === undefined || disabled) {
      return;
    }
    const dayLabel = result.days === 1 ? "dia" : "dias";
    onInsert(
      `DUM ${result.dumFormatted} · IG ${result.weeks} sem e ${result.days} ${dayLabel} · DPP ${result.dppFormatted}`,
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] px-3 py-2">
      <div className="flex items-center gap-2">
        <label
          htmlFor="calc-dum-date"
          className="text-[11px] font-bold text-[#1E7A84]"
        >
          DUM (Obstétrico)
        </label>
        <input
          id="calc-dum-date"
          type="date"
          value={dum}
          onChange={(event) => {
            setDum(event.target.value);
          }}
          className="rounded-lg border border-[#C3E7EC] bg-white px-2 py-1 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
        />
      </div>

      {error !== null && (
        <span className="text-[11px] font-medium text-red-700">{error}</span>
      )}

      {result !== null && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#263547]">
            <span className="rounded-md border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 font-semibold tabular-nums text-[#263547]">
              IG: {result.weeks} sem e {result.days} {result.days === 1 ? "dia" : "dias"}
            </span>
            <span className="rounded-md border border-[#C3E7EC] bg-white px-2 py-0.5 font-semibold tabular-nums text-[#263547]">
              DPP: {result.dppFormatted}
            </span>
          </div>

          {onInsert !== undefined && !disabled && (
            <button
              type="button"
              onClick={handleInsert}
              className="ml-auto rounded-lg bg-[#1E7A84] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#17626A]"
            >
              Inserir na indicação
            </button>
          )}
        </>
      )}
    </div>
  );
}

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
    <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/80">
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
          const hasWeight = weightInput.trim().length > 0 || (initialWeightKg !== null && initialWeightKg > 0);
          if (!isOpen && !hasWeight && !requestedLatestWeight && loadLatestWeightKg !== undefined) {
            setRequestedLatestWeight(true);
            void loadLatestWeightKg()
              .then((latest) => {
                if (latest !== null) setWeightInput((current) => (current.trim().length === 0 ? String(latest) : current));
              })
              .catch(() => undefined);
          }
        }}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-[#1E7A84] transition-colors hover:text-[#263547]"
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
        <span className="text-[11px] font-medium text-[#263547]/70">
          {isOpen ? "Recolher" : "Abrir"}
        </span>
      </button>

      {isOpen && (
        <div className="space-y-2.5 border-t border-[#C3E7EC] px-3 py-2.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <label
                htmlFor="ped-calc-weight"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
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
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-dose"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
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
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-conc"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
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
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>

            <div>
              <label
                htmlFor="ped-calc-div"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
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
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>
          </div>

          {mlPerDose !== null && mgPerDose !== null && totalDailyMg !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-3 py-2 text-xs text-[#263547]">
              <div className="flex items-baseline gap-1.5">
                <span className="font-semibold text-[#1E7A84]">Por tomada:</span>
                <span className="text-sm font-bold tabular-nums text-[#263547]">
                  {mlPerDose.toLocaleString("pt-BR", {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 2,
                  })}{" "}
                  mL
                </span>
                <span className="text-[11px] tabular-nums text-[#263547]/75">
                  (
                  {mgPerDose.toLocaleString("pt-BR", {
                    maximumFractionDigits: 1,
                  })}{" "}
                  mg)
                </span>
              </div>
              <span className="text-[11px] tabular-nums text-[#263547]/80">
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
            <p className="text-[11px] text-[#263547]/65">
              Informe peso, dose, concentração e tomadas por dia para calcular o volume em mL.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
