"use client";

import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { OBSERVATION_CATEGORIES } from "@/lib/clinical/observation-codes";
import type { BirthGestationalAge } from "@/lib/clinical/pediatric-growth";
import { EvolutionChart, Sparkline } from "./evolution-chart";
import {
  CATEGORY_LABELS,
  chartPoints,
  evolutionEntries,
  formatObservationDate,
  formatObservationValue,
  INTERPRETATION_LABELS,
  latestValueText,
  observationSeriesResponseSchema,
  periodStart,
  PERIODS,
  SOURCE_LABELS,
  unitLabel,
} from "./evolution-model";
import type { EvolutionEntry, ObservationPointDto, PeriodKey } from "./evolution-model";
import { GrowthCurveView } from "./growth-curve-chart";
import { birthGestationalAgeOf, hasGrowthCurve } from "./growth-curve-model";
import type { GrowthPatient } from "./growth-curve-model";

type PanelState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly entries: readonly EvolutionEntry[];
      readonly birth: BirthGestationalAge;
    };

function interpretationOf(point: ObservationPointDto | undefined): string {
  return point?.interpretation === null || point?.interpretation === undefined
    ? "—"
    : INTERPRETATION_LABELS[point.interpretation];
}

function EntryButton({
  entry,
  onOpen,
}: {
  readonly entry: EvolutionEntry;
  readonly onOpen: () => void;
}) {
  const latest =
    entry.lines[0] === undefined ? undefined : chartPoints(entry.lines[0], null).at(-1);
  const value = latestValueText(entry, null);
  const interpretation = latest?.point.interpretation ?? null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-primary-600"
    >
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold text-neutral-900">{entry.label}</span>
        <span className="block text-[11px] tabular-nums text-neutral-900/80">
          {[
            value === null ? null : `${value} ${unitLabel(entry.unit)}`.trim(),
            latest === undefined ? null : formatObservationDate(latest.time),
            interpretation === null ? null : INTERPRETATION_LABELS[interpretation],
          ]
            .filter((part): part is string => part !== null)
            .join(" · ")}
        </span>
      </span>
      <Sparkline entry={entry} />
    </button>
  );
}

function EntryList({
  entries,
  onOpen,
}: {
  readonly entries: readonly EvolutionEntry[];
  readonly onOpen: (key: string) => void;
}) {
  return (
    <div className="space-y-3">
      {OBSERVATION_CATEGORIES.map((category) => {
        const inCategory = entries.filter((entry) => entry.category === category);
        return inCategory.length === 0 ? null : (
          <CategorySection key={category} title={CATEGORY_LABELS[category]}>
            <ul className="space-y-0.5">
              {inCategory.map((entry) => (
                <li key={entry.key}>
                  <EntryButton entry={entry} onOpen={() => onOpen(entry.key)} />
                </li>
              ))}
            </ul>
          </CategorySection>
        );
      })}
    </div>
  );
}

function CategorySection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3
        id={headingId}
        className="mb-1 px-2 text-[11px] font-bold uppercase tracking-wide text-primary-700"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

interface TableRow {
  readonly time: number;
  readonly values: readonly (ObservationPointDto | undefined)[];
}

/** One row per measurement instant, newest first; systolic and diastolic share their row. */
function tableRows(entry: EvolutionEntry, start: Date | null): TableRow[] {
  const byTime = new Map<number, (ObservationPointDto | undefined)[]>();
  entry.lines.forEach((line, index) => {
    for (const point of chartPoints(line, start)) {
      const values = byTime.get(point.time) ?? entry.lines.map(() => undefined);
      values[index] = point.point;
      byTime.set(point.time, values);
    }
  });
  return [...byTime.entries()]
    .map(([time, values]) => ({ time, values }))
    .sort((a, b) => b.time - a.time);
}

function ValuesTable({
  entry,
  start,
}: {
  readonly entry: EvolutionEntry;
  readonly start: Date | null;
}) {
  const rows = tableRows(entry, start);
  if (rows.length === 0) {
    return null;
  }
  const single = entry.lines.length === 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[11px] text-neutral-900">
        <caption className="sr-only">{`Valores de ${entry.label}`}</caption>
        <thead>
          <tr className="border-b border-neutral-200">
            <th scope="col" className="py-1 pr-2 font-semibold">
              Data
            </th>
            {entry.lines.map((line) => (
              <th key={line.series.code} scope="col" className="py-1 pr-2 font-semibold">
                {single ? "Valor" : line.label}
              </th>
            ))}
            <th scope="col" className="py-1 pr-2 font-semibold">
              Interpretação
            </th>
            <th scope="col" className="py-1 pr-2 font-semibold">
              Origem
            </th>
            <th scope="col" className="py-1 font-semibold">
              Registrado por
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const first = row.values.find((value) => value !== undefined);
            return (
              <tr key={row.time} className="border-b border-neutral-100 last:border-0">
                <td className="py-1 pr-2 tabular-nums">{formatObservationDate(row.time)}</td>
                {row.values.map((value, index) => (
                  <td
                    key={entry.lines[index]?.series.code ?? index}
                    className="py-1 pr-2 tabular-nums"
                  >
                    {value?.value === null || value?.value === undefined
                      ? "—"
                      : formatObservationValue(value.value, entry.decimals)}
                  </td>
                ))}
                <td className="py-1 pr-2">{interpretationOf(first)}</td>
                <td className="py-1 pr-2">
                  {first === undefined ? "—" : SOURCE_LABELS[first.source]}
                </td>
                <td className="py-1">{first?.recordedBy.name ?? "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface EntryDetailProps {
  readonly entry: EvolutionEntry;
  readonly growthPatient: GrowthPatient | undefined;
  readonly birth: BirthGestationalAge;
  readonly onBack: () => void;
}

const CHART_MODES = [
  { key: "TIMELINE", label: "Linha do tempo" },
  { key: "GROWTH", label: "Curva da OMS" },
] as const;

type ChartMode = (typeof CHART_MODES)[number]["key"];

const TOGGLE_CLASS =
  "cursor-pointer rounded-lg border border-neutral-200 px-2 py-1 text-[11px] font-semibold text-neutral-900 has-checked:bg-primary-600 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-primary-600";

function EntryDetail({ entry, growthPatient, birth, onBack }: EntryDetailProps) {
  const [period, setPeriod] = useState<PeriodKey>("ALL");
  const [mode, setMode] = useState<ChartMode>("TIMELINE");
  const name = useId();
  const modeName = useId();
  const start = periodStart(period, new Date());
  const growth = hasGrowthCurve(entry, growthPatient) ? growthPatient : undefined;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-neutral-900">{entry.label}</h3>
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg px-2 py-1 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"
        >
          Voltar à lista
        </button>
      </div>
      {growth !== undefined && (
        <fieldset className="flex gap-1">
          <legend className="sr-only">Tipo de gráfico</legend>
          {CHART_MODES.map((option) => (
            <label key={option.key} className={TOGGLE_CLASS}>
              <input
                type="radio"
                name={modeName}
                value={option.key}
                checked={mode === option.key}
                onChange={() => setMode(option.key)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      )}
      {growth !== undefined && mode === "GROWTH" ? (
        <GrowthCurveView entry={entry} patient={growth} birth={birth} />
      ) : (
        <>
          <fieldset className="flex gap-1">
            <legend className="sr-only">Período</legend>
            {PERIODS.map((option) => (
              <label key={option.key} className={TOGGLE_CLASS}>
                <input
                  type="radio"
                  name={name}
                  value={option.key}
                  checked={period === option.key}
                  onChange={() => setPeriod(option.key)}
                  className="sr-only"
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <EvolutionChart entry={entry} start={start} />
          <ValuesTable entry={entry} start={start} />
        </>
      )}
    </div>
  );
}

/**
 * The "Evolução" tab (spec 04, D3; OD6): per category, each numeric code with its latest value,
 * date, interpretation and mini chart; a code opens as a line chart with its table. Fetches once,
 * when mounted: its parent mounts it only when the doctor opens the tab. Given the patient's birth
 * date and sex, a weight, length/height, BMI or head circumference also opens on the WHO growth
 * curves (spec 04, D6).
 */
export function EvolutionPanel({
  patientId,
  growthPatient,
}: {
  readonly patientId: string;
  readonly growthPatient?: GrowthPatient;
}) {
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch(
          `/api/v1/patients/${encodeURIComponent(patientId)}/observations`,
          { cache: "no-store" },
        );
        const parsed = observationSeriesResponseSchema.safeParse(
          await response.json().catch(() => null),
        );
        if (!cancelled) {
          setState(
            response.ok && parsed.success
              ? {
                  kind: "ready",
                  entries: evolutionEntries(parsed.data.data.series),
                  birth: birthGestationalAgeOf(parsed.data.data.series),
                }
              : { kind: "error" },
          );
        }
      } catch {
        if (!cancelled) {
          setState({ kind: "error" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  if (state.kind === "loading") {
    return (
      <p role="status" className="p-3 text-xs text-neutral-900/80">
        Carregando evolução...
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <p role="alert" className="p-3 text-xs text-danger-800">
        Não foi possível carregar a evolução.
      </p>
    );
  }
  if (state.entries.length === 0) {
    return <p className="p-3 text-xs text-neutral-900/70">Nenhuma observação registrada.</p>;
  }
  const open = state.entries.find((entry) => entry.key === openKey);
  return (
    <div className="p-2">
      {open === undefined ? (
        <EntryList entries={state.entries} onOpen={setOpenKey} />
      ) : (
        <EntryDetail
          entry={open}
          growthPatient={growthPatient}
          birth={state.birth}
          onBack={() => setOpenKey(null)}
        />
      )}
    </div>
  );
}
