import type { ObservationSource } from "@/lib/clinical/observation-codes";
import {
  chartPoints,
  formatObservationDate,
  formatObservationValue,
  latestValueText,
  referenceRangeText,
  SOURCE_LABELS,
  unitLabel,
} from "./evolution-model";
import type { ChartPoint, EvolutionEntry } from "./evolution-model";

const WIDTH = 320;
const HEIGHT = 160;
interface Margin {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const MARGIN: Margin = { top: 10, right: 10, bottom: 22, left: 40 };
const SPARK_MARGIN: Margin = { top: 2, right: 2, bottom: 2, left: 2 };
const LINE_COLORS = ["#028058", "#141a18"] as const;
const BAND_FILL = "#b3e9ce";

/** One marker shape per origin, so the origin reads without color too. */
function Marker({
  source,
  x,
  y,
  color,
}: {
  readonly source: ObservationSource;
  readonly x: number;
  readonly y: number;
  readonly color: string;
}) {
  switch (source) {
    case "TRIAGE":
      return <circle cx={x} cy={y} r={3.5} fill="white" stroke={color} strokeWidth={1.75} />;
    case "CONSULTATION":
      return <rect x={x - 3.5} y={y - 3.5} width={7} height={7} fill={color} />;
    case "EXAM_RESULT":
      return (
        <path
          d={`M ${x} ${y - 4.5} L ${x + 4.5} ${y} L ${x} ${y + 4.5} L ${x - 4.5} ${y} Z`}
          fill={color}
        />
      );
    case "AI_EXTRACTION":
      return (
        <path
          d={`M ${x} ${y - 4.5} L ${x + 4.5} ${y + 3.5} L ${x - 4.5} ${y + 3.5} Z`}
          fill="white"
          stroke={color}
          strokeWidth={1.5}
        />
      );
  }
}

interface Scale {
  readonly x: (time: number) => number;
  readonly y: (value: number) => number;
  readonly minValue: number;
  readonly maxValue: number;
}

function scaleOf(
  lines: readonly (readonly ChartPoint[])[],
  band: readonly number[],
  width: number,
  height: number,
  margin: Margin,
): Scale {
  const all = lines.flat();
  const times = all.map((point) => point.time);
  const values = [...all.map((point) => point.value), ...band];
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  let minValue = Math.min(...values);
  let maxValue = Math.max(...values);
  const pad =
    maxValue === minValue ? Math.max(Math.abs(maxValue) * 0.1, 1) : (maxValue - minValue) * 0.1;
  minValue -= pad;
  maxValue += pad;
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  return {
    x: (time) =>
      maxTime === minTime
        ? margin.left + plotWidth / 2
        : margin.left + ((time - minTime) / (maxTime - minTime)) * plotWidth,
    y: (value) => margin.top + (1 - (value - minValue) / (maxValue - minValue)) * plotHeight,
    minValue,
    maxValue,
  };
}

function pathOf(points: readonly ChartPoint[], scale: Scale): string {
  return points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${scale.x(point.time).toFixed(1)} ${scale.y(point.value).toFixed(1)}`,
    )
    .join(" ");
}

/** The pt-BR summary a screen reader announces for the chart; the table below has every value. */
function chartSummary(
  entry: EvolutionEntry,
  points: readonly ChartPoint[],
  start: Date | null,
): string {
  const times = points.map((point) => point.time);
  const count = new Set(times).size;
  const unit = unitLabel(entry.unit);
  const parts = [
    `Gráfico de ${entry.label}: ${count} ${count === 1 ? "valor" : "valores"} de ${formatObservationDate(Math.min(...times))} a ${formatObservationDate(Math.max(...times))}`,
    `último ${latestValueText(entry, start) ?? "—"} ${unit}`.trim(),
  ];
  const range = entry.lines[0]?.series.referenceRange ?? null;
  if (range !== null && range.low !== null && range.high !== null) {
    parts.push(
      `faixa de referência de ${formatObservationValue(range.low, entry.decimals)} a ${formatObservationValue(range.high, entry.decimals)} ${unit}`.trim(),
    );
  }
  return `${parts.join("; ")}.`;
}

interface EvolutionChartProps {
  readonly entry: EvolutionEntry;
  /** The first instant of the chosen period, or `null` for everything. */
  readonly start: Date | null;
}

/** Line chart of one entry: reference band, one line per series, points marked by origin. */
export function EvolutionChart({ entry, start }: EvolutionChartProps) {
  const lines = entry.lines.map((line) => chartPoints(line, start));
  const all = lines.flat();
  if (all.length === 0) {
    return (
      <p className="px-1 py-6 text-center text-xs text-neutral-900/70">Nenhum valor no período.</p>
    );
  }
  const range = entry.lines[0]?.series.referenceRange ?? null;
  const band = [range?.low, range?.high].filter(
    (value): value is number => value !== null && value !== undefined,
  );
  const scale = scaleOf(lines, band, WIDTH, HEIGHT, MARGIN);
  const bandTop = scale.y(range?.high ?? scale.maxValue);
  const bandBottom = scale.y(range?.low ?? scale.minValue);
  const sources = [...new Set(all.map((point) => point.point.source))];
  const rangeText = referenceRangeText(entry);
  const times = all.map((point) => point.time);

  return (
    <figure className="space-y-2">
      <svg
        role="img"
        aria-label={chartSummary(entry, all, start)}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full"
      >
        {band.length > 0 && (
          <rect
            x={MARGIN.left}
            y={bandTop}
            width={WIDTH - MARGIN.left - MARGIN.right}
            height={Math.max(bandBottom - bandTop, 1)}
            fill={BAND_FILL}
            opacity={0.6}
          />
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
          {formatObservationValue(scale.maxValue, entry.decimals)}
        </text>
        <text
          x={MARGIN.left - 4}
          y={scale.y(scale.minValue)}
          textAnchor="end"
          fontSize={9}
          fill="#141a18"
        >
          {formatObservationValue(scale.minValue, entry.decimals)}
        </text>
        <text x={MARGIN.left} y={HEIGHT - 6} fontSize={9} fill="#141a18">
          {formatObservationDate(Math.min(...times))}
        </text>
        <text x={WIDTH - MARGIN.right} y={HEIGHT - 6} textAnchor="end" fontSize={9} fill="#141a18">
          {formatObservationDate(Math.max(...times))}
        </text>
        {lines.map((points, index) => {
          const color = LINE_COLORS[index % LINE_COLORS.length] ?? "#141a18";
          return (
            <g key={entry.lines[index]?.series.code ?? index}>
              <path
                d={pathOf(points, scale)}
                fill="none"
                stroke={color}
                strokeWidth={1.75}
                strokeDasharray={index === 1 ? "4 3" : undefined}
              />
              {points.map((point) => (
                <Marker
                  key={`${point.time}-${point.point.id ?? "derived"}`}
                  source={point.point.source}
                  x={scale.x(point.time)}
                  y={scale.y(point.value)}
                  color={color}
                />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ul
          aria-label="Legenda do gráfico"
          className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-neutral-900"
        >
          {entry.lines.length > 1 &&
            entry.lines.map((line, index) => (
              <li key={line.series.code} className="flex items-center gap-1">
                <svg aria-hidden="true" viewBox="0 0 16 6" className="h-1.5 w-4">
                  <line
                    x1={0}
                    y1={3}
                    x2={16}
                    y2={3}
                    stroke={LINE_COLORS[index % LINE_COLORS.length]}
                    strokeWidth={2}
                    strokeDasharray={index === 1 ? "4 3" : undefined}
                  />
                </svg>
                {line.label}
              </li>
            ))}
          {sources.map((source) => (
            <li key={source} className="flex items-center gap-1">
              <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3">
                <Marker source={source} x={6} y={6} color="#141a18" />
              </svg>
              {SOURCE_LABELS[source]}
            </li>
          ))}
          {rangeText !== null && (
            <li className="flex items-center gap-1">
              <span aria-hidden="true" className="inline-block h-2 w-4 rounded-xs bg-primary-100" />
              {`Faixa de referência: ${rangeText}`}
            </li>
          )}
        </ul>
      </figcaption>
    </figure>
  );
}

/** The mini chart of a list row: the shape of the last values, no axes. */
export function Sparkline({ entry }: { readonly entry: EvolutionEntry }) {
  const lines = entry.lines.map((line) => chartPoints(line, null));
  const width = 64;
  const height = 20;
  if (lines.flat().length === 0) {
    return null;
  }
  const scale = scaleOf(lines, [], width, height, SPARK_MARGIN);
  return (
    <svg
      role="img"
      aria-label={`Tendência de ${entry.label}`}
      viewBox={`0 0 ${width} ${height}`}
      className="h-5 w-16 shrink-0"
    >
      {lines.map((points, index) => (
        <path
          key={entry.lines[index]?.series.code ?? index}
          d={
            points.length === 1
              ? `M ${scale.x(points[0]?.time ?? 0) - 2} ${scale.y(points[0]?.value ?? 0)} h 4`
              : pathOf(points, scale)
          }
          fill="none"
          stroke={LINE_COLORS[index % LINE_COLORS.length]}
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}
