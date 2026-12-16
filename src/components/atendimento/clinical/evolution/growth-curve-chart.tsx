"use client";

import type { PercentileCurvePoint } from "@/lib/clinical/calculators/who-growth";
import {
  formatAgeDaysPtBr,
  formatPercentilePtBr,
  formatZScorePtBr,
  growthPercentileTextPtBr,
  growthZScoreTextPtBr,
  PRETERM_CURVES_ADVICE_PT_BR,
} from "@/lib/clinical/pediatric-growth";
import type { BirthGestationalAge } from "@/lib/clinical/pediatric-growth";
import { useWhoGrowth } from "../growth/who-growth-loader";
import { formatObservationDate, formatObservationValue, unitLabel } from "./evolution-model";
import type { EvolutionEntry } from "./evolution-model";
import { growthCurve } from "./growth-curve-model";
import type { GrowthCurve, GrowthCurvePoint, GrowthPatient } from "./growth-curve-model";

const WIDTH = 320;
const HEIGHT = 180;
const MARGIN = { top: 10, right: 10, bottom: 22, left: 40 } as const;
const OUTER_BAND_FILL = "#edfbf3";
const INNER_BAND_FILL = "#b3e9ce";
const MEDIAN_COLOR = "#028058";
const PATIENT_COLOR = "#141a18";

interface Scale {
  readonly x: (ageDays: number) => number;
  readonly y: (value: number) => number;
  readonly minAge: number;
  readonly maxAge: number;
  readonly minValue: number;
  readonly maxValue: number;
}

function scaleOf(curve: GrowthCurve): Scale {
  const ages = [
    ...curve.points.map((point) => point.ageDays),
    ...curve.bands.map((band) => band.ageDays),
  ];
  const values = [
    ...curve.points.map((point) => point.value),
    ...curve.bands.flatMap((band) => [band.p3, band.p97]),
  ];
  const minAge = Math.min(...ages);
  const maxAge = Math.max(...ages);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = high === low ? 1 : (high - low) * 0.05;
  const minValue = low - pad;
  const maxValue = high + pad;
  const plotWidth = WIDTH - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  return {
    x: (ageDays) =>
      maxAge === minAge
        ? MARGIN.left + plotWidth / 2
        : MARGIN.left + ((ageDays - minAge) / (maxAge - minAge)) * plotWidth,
    y: (value) => MARGIN.top + (1 - (value - minValue) / (maxValue - minValue)) * plotHeight,
    minAge,
    maxAge,
    minValue,
    maxValue,
  };
}

type BandKey = "p3" | "p15" | "p50" | "p85" | "p97";

function linePath(bands: readonly PercentileCurvePoint[], key: BandKey, scale: Scale): string {
  return bands
    .map(
      (band, index) =>
        `${index === 0 ? "M" : "L"} ${scale.x(band.ageDays).toFixed(1)} ${scale.y(band[key]).toFixed(1)}`,
    )
    .join(" ");
}

/** The area between two percentile curves: along the upper one, back along the lower one. */
function bandPath(
  bands: readonly PercentileCurvePoint[],
  upper: BandKey,
  lower: BandKey,
  scale: Scale,
): string {
  const back = [...bands]
    .reverse()
    .map((band) => `L ${scale.x(band.ageDays).toFixed(1)} ${scale.y(band[lower]).toFixed(1)}`);
  return `${linePath(bands, upper, scale)} ${back.join(" ")} Z`;
}

function ageText(point: GrowthCurvePoint): string {
  return `${formatAgeDaysPtBr(point.ageDays)}${point.corrected ? " (corrigida)" : ""}`;
}

function curveSummary(entry: EvolutionEntry, curve: GrowthCurve): string {
  const first = curve.points[0];
  const last = curve.points.at(-1);
  const count = curve.points.length;
  const parts = [
    `Curva de crescimento da OMS: ${entry.label}`,
    `faixas de percentil P3 a P97 e P15 a P85 com a mediana`,
    `${count} ${count === 1 ? "medida" : "medidas"} do paciente${first === undefined || last === undefined ? "" : ` de ${ageText(first)} a ${ageText(last)}`}`,
  ];
  if (last !== undefined && last.percentile !== null && last.zScore !== null) {
    parts.push(
      `última no ${formatPercentilePtBr(last.percentile)}, escore Z ${formatZScorePtBr(last.zScore)}`,
    );
  } else if (last !== undefined && last.result.status === "OUT_OF_RANGE") {
    parts.push(`última com escore Z ${growthZScoreTextPtBr(last.result)}`);
  }
  return `${parts.join("; ")}.`;
}

function CurveSvg({
  entry,
  curve,
}: {
  readonly entry: EvolutionEntry;
  readonly curve: GrowthCurve;
}) {
  const scale = scaleOf(curve);
  const patientPath = curve.points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${scale.x(point.ageDays).toFixed(1)} ${scale.y(point.value).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      role="img"
      aria-label={curveSummary(entry, curve)}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="h-auto w-full"
    >
      {curve.bands.length > 1 && (
        <>
          <path
            data-percentile-band="P3-P97"
            d={bandPath(curve.bands, "p97", "p3", scale)}
            fill={OUTER_BAND_FILL}
          />
          <path
            data-percentile-band="P15-P85"
            d={bandPath(curve.bands, "p85", "p15", scale)}
            fill={INNER_BAND_FILL}
          />
          <path
            d={linePath(curve.bands, "p50", scale)}
            fill="none"
            stroke={MEDIAN_COLOR}
            strokeWidth={1.25}
            strokeDasharray="4 3"
          />
        </>
      )}
      <line
        x1={MARGIN.left}
        y1={HEIGHT - MARGIN.bottom}
        x2={WIDTH - MARGIN.right}
        y2={HEIGHT - MARGIN.bottom}
        stroke="#141a18"
        strokeOpacity={0.3}
      />
      <text
        x={MARGIN.left - 4}
        y={scale.y(scale.maxValue) + 8}
        textAnchor="end"
        fontSize={9}
        fill="#141a18"
      >
        {formatObservationValue(scale.maxValue, 1)}
      </text>
      <text
        x={MARGIN.left - 4}
        y={scale.y(scale.minValue)}
        textAnchor="end"
        fontSize={9}
        fill="#141a18"
      >
        {formatObservationValue(scale.minValue, 1)}
      </text>
      <text x={MARGIN.left} y={HEIGHT - 6} fontSize={9} fill="#141a18">
        {formatAgeDaysPtBr(scale.minAge)}
      </text>
      <text x={WIDTH - MARGIN.right} y={HEIGHT - 6} textAnchor="end" fontSize={9} fill="#141a18">
        {formatAgeDaysPtBr(scale.maxAge)}
      </text>
      <path d={patientPath} fill="none" stroke={PATIENT_COLOR} strokeWidth={1.75} />
      {curve.points.map((point) => (
        <circle
          key={point.time}
          data-patient-point=""
          cx={scale.x(point.ageDays)}
          cy={scale.y(point.value)}
          r={3.5}
          fill={PATIENT_COLOR}
        />
      ))}
    </svg>
  );
}

function CurveLegend() {
  const swatch = (colorClass: string) => (
    <span aria-hidden="true" className={`inline-block h-2 w-4 rounded-md ${colorClass}`} />
  );
  return (
    <ul
      aria-label="Legenda da curva de crescimento"
      className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-neutral-900"
    >
      <li className="flex items-center gap-1">
        <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3">
          <circle cx={6} cy={6} r={3.5} fill={PATIENT_COLOR} />
        </svg>
        Paciente
      </li>
      <li className="flex items-center gap-1">
        <svg aria-hidden="true" viewBox="0 0 16 6" className="h-1.5 w-4">
          <line
            x1={0}
            y1={3}
            x2={16}
            y2={3}
            stroke={MEDIAN_COLOR}
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        </svg>
        Mediana (P50)
      </li>
      <li className="flex items-center gap-1">
        {swatch("bg-primary-100")}
        P15 a P85
      </li>
      <li className="flex items-center gap-1">
        {swatch("bg-primary-50")}
        P3 a P97
      </li>
    </ul>
  );
}

function CurveTable({
  entry,
  curve,
}: {
  readonly entry: EvolutionEntry;
  readonly curve: GrowthCurve;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs text-neutral-900">
        <caption className="sr-only">{`Valores de ${entry.label} na curva da OMS`}</caption>
        <thead>
          <tr className="border-b border-neutral-200">
            <th scope="col" className="py-1 pr-2 font-semibold">
              Data
            </th>
            <th scope="col" className="py-1 pr-2 font-semibold">
              Idade
            </th>
            <th
              scope="col"
              className="py-1 pr-2 font-semibold"
            >{`Valor${entry.unit === null ? "" : ` (${unitLabel(entry.unit)})`}`}</th>
            <th scope="col" className="py-1 pr-2 font-semibold">
              Escore Z
            </th>
            <th scope="col" className="py-1 font-semibold">
              Percentil
            </th>
          </tr>
        </thead>
        <tbody>
          {curve.points.map((point) => (
            <tr key={point.time} className="border-b border-neutral-100 last:border-0">
              <td className="py-1 pr-2 tabular-nums">{formatObservationDate(point.time)}</td>
              <td className="py-1 pr-2">{ageText(point)}</td>
              <td className="py-1 pr-2 tabular-nums">
                {formatObservationValue(point.value, entry.decimals)}
              </td>
              <td className="py-1 pr-2 tabular-nums">{growthZScoreTextPtBr(point.result)}</td>
              <td className="py-1 tabular-nums">{growthPercentileTextPtBr(point.result)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface GrowthCurveViewProps {
  readonly entry: EvolutionEntry;
  readonly patient: GrowthPatient;
  readonly birth: BirthGestationalAge;
}

/**
 * The growth-curve mode of an "Evolução" entry (spec 04, D6; OD7): the WHO P3–P97 and P15–P85
 * bands and median of the patient's sex, the patient's measurements by age (corrected for a
 * preterm child up to two years) and, as its text alternative, the table with z-score and
 * percentile. Loads the WHO tables when it opens. Pending clinical validation (Dra. Adalfa).
 */
export function GrowthCurveView({ entry, patient, birth }: GrowthCurveViewProps) {
  const state = useWhoGrowth(true);
  if (state.kind === "error") {
    return (
      <p role="alert" className="px-1 py-6 text-center text-xs text-danger-800">
        Não foi possível carregar as curvas da OMS.
      </p>
    );
  }
  if (state.kind !== "ready") {
    return (
      <p role="status" className="px-1 py-6 text-center text-xs text-neutral-900/80">
        Carregando curvas da OMS...
      </p>
    );
  }
  const curve = growthCurve(state.who, entry, patient, birth);
  if (curve === null) {
    return (
      <p className="px-1 py-6 text-center text-xs text-neutral-900/70">
        Nenhuma medida na faixa de idade das curvas da OMS.
      </p>
    );
  }
  const preterm =
    curve.pretermPointCount === 0 ? null : (
      <p className="text-xs text-warning-900">
        {`${curve.pretermPointCount} ${curve.pretermPointCount === 1 ? "medida" : "medidas"} antes do termo corrigido fora da curva da OMS: ${PRETERM_CURVES_ADVICE_PT_BR}.`}
      </p>
    );
  if (curve.points.length === 0) {
    return <div className="px-1 py-6 text-center">{preterm}</div>;
  }
  return (
    <div className="space-y-2">
      <figure className="space-y-2">
        <CurveSvg entry={entry} curve={curve} />
        <figcaption>
          <CurveLegend />
        </figcaption>
      </figure>
      {preterm}
      <CurveTable entry={entry} curve={curve} />
      <p className="text-xs text-neutral-900/70">
        Fonte: OMS, Child Growth Standards (2006) e Growth Reference 5–19 anos (2007). Pendente de
        validação clínica.
      </p>
    </div>
  );
}
