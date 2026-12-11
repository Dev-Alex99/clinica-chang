import { z } from "zod";
import { LAB_UNIT_LABELS } from "@/lib/clinical/lab-observation-codes";
import {
  OBSERVATION_CATEGORIES,
  OBSERVATION_INTERPRETATIONS,
  OBSERVATION_SOURCES,
  OBSERVATION_VALUE_TYPES,
} from "@/lib/clinical/observation-codes";
import type {
  ObservationCategory,
  ObservationInterpretation,
  ObservationSource,
} from "@/lib/clinical/observation-codes";

const pointSchema = z.object({
  id: z.string().nullable(),
  measuredAt: z.string(),
  value: z.number().nullable(),
  valueText: z.string().nullable(),
  valueCode: z.string().nullable(),
  valueDate: z.string().nullable(),
  unit: z.string(),
  source: z.enum(OBSERVATION_SOURCES),
  interpretation: z.enum(OBSERVATION_INTERPRETATIONS).nullable(),
  referenceLow: z.number().nullable(),
  referenceHigh: z.number().nullable(),
  referenceText: z.string().nullable(),
  qualifier: z.string().nullable(),
  recordedBy: z.object({ userId: z.string(), name: z.string() }),
});

const seriesSchema = z.object({
  code: z.string(),
  displayPt: z.string(),
  category: z.enum(OBSERVATION_CATEGORIES),
  valueType: z.enum(OBSERVATION_VALUE_TYPES),
  unit: z.string().nullable(),
  decimals: z.number().nullable(),
  derived: z.boolean(),
  referenceRange: z
    .object({
      low: z.number().nullable(),
      high: z.number().nullable(),
      text: z.string().nullable(),
    })
    .nullable(),
  points: z.array(pointSchema),
});

/** `GET /api/v1/patients/:id/observations`. */
export const observationSeriesResponseSchema = z.object({
  data: z.object({ series: z.array(seriesSchema) }),
});

export type ObservationSeriesDto = z.infer<typeof seriesSchema>;
export type ObservationPointDto = z.infer<typeof pointSchema>;

export const CATEGORY_LABELS: Readonly<Record<ObservationCategory, string>> = {
  VITAL: "Sinais vitais",
  ANTHROPOMETRY: "Antropometria",
  LAB: "Exames laboratoriais",
  ALLERGY_TEST: "Testes alérgicos",
  ULTRASOUND: "Ultrassonografia",
  HISTORY: "Antecedentes",
  SCORE: "Escores",
};

export const SOURCE_LABELS: Readonly<Record<ObservationSource, string>> = {
  TRIAGE: "Triagem",
  CONSULTATION: "Consulta",
  EXAM_RESULT: "Exame",
  AI_EXTRACTION: "Extração automática",
};

export const INTERPRETATION_LABELS: Readonly<Record<ObservationInterpretation, string>> = {
  NORMAL: "Normal",
  LOW: "Baixo",
  HIGH: "Alto",
  CRITICAL_LOW: "Criticamente baixo",
  CRITICAL_HIGH: "Criticamente alto",
  ABNORMAL: "Alterado",
  POSITIVE: "Positivo",
  NEGATIVE: "Negativo",
  EQUIVOCAL: "Indeterminado",
};

/** UCUM units as the doctor reads them. */
const UNIT_LABELS: Readonly<Record<string, string>> = {
  "mm[Hg]": "mmHg",
  Cel: "°C",
  "/min": "/min",
  "kg/m2": "kg/m²",
  ...LAB_UNIT_LABELS,
};

export function unitLabel(unit: string | null): string {
  return unit === null ? "" : (UNIT_LABELS[unit] ?? unit);
}

/** One line of a chart: a numeric series with its points that have a value. */
export interface EvolutionLine {
  readonly label: string;
  readonly series: ObservationSeriesDto;
}

/** One row of the "Evolução" list: a code, or systolic and diastolic pressure together (OD6). */
export interface EvolutionEntry {
  readonly key: string;
  readonly label: string;
  readonly category: ObservationCategory;
  readonly unit: string | null;
  readonly decimals: number | null;
  readonly lines: readonly EvolutionLine[];
}

const BLOOD_PRESSURE_LABEL = "Pressão arterial (mmHg)";

/** The numeric series as list entries, blood pressure merged into one, in the server's order. */
export function evolutionEntries(series: readonly ObservationSeriesDto[]): EvolutionEntry[] {
  const numeric = series.filter(
    (entry) => entry.valueType === "QUANTITY" && entry.points.some((point) => point.value !== null),
  );
  const systolic = numeric.find((entry) => entry.code === "BP_SYSTOLIC");
  const diastolic = numeric.find((entry) => entry.code === "BP_DIASTOLIC");
  const entries: EvolutionEntry[] = [];
  for (const entry of numeric) {
    if (entry === diastolic && systolic !== undefined) {
      continue;
    }
    if (entry === systolic) {
      entries.push({
        key: "BLOOD_PRESSURE",
        label: diastolic === undefined ? entry.displayPt : BLOOD_PRESSURE_LABEL,
        category: entry.category,
        unit: entry.unit,
        decimals: entry.decimals,
        lines:
          diastolic === undefined
            ? [{ label: "Sistólica", series: entry }]
            : [
                { label: "Sistólica", series: entry },
                { label: "Diastólica", series: diastolic },
              ],
      });
      continue;
    }
    entries.push({
      key: entry.code,
      label: entry.displayPt,
      category: entry.category,
      unit: entry.unit,
      decimals: entry.decimals,
      lines: [{ label: entry.displayPt, series: entry }],
    });
  }
  return entries;
}

export const PERIODS = [
  { key: "6M", label: "6 meses", months: 6 },
  { key: "1Y", label: "1 ano", months: 12 },
  { key: "ALL", label: "Tudo", months: null },
] as const;

export type PeriodKey = (typeof PERIODS)[number]["key"];

/** The first instant the period shows, or `null` for everything. */
export function periodStart(period: PeriodKey, now: Date): Date | null {
  const months = PERIODS.find((entry) => entry.key === period)?.months ?? null;
  if (months === null) {
    return null;
  }
  const start = new Date(now);
  start.setMonth(start.getMonth() - months);
  return start;
}

export interface ChartPoint {
  readonly time: number;
  readonly value: number;
  readonly point: ObservationPointDto;
}

/** A line's points with a value, oldest first, from `start` on. */
export function chartPoints(line: EvolutionLine, start: Date | null): ChartPoint[] {
  const from = start?.getTime() ?? Number.NEGATIVE_INFINITY;
  const points: ChartPoint[] = [];
  for (const point of line.series.points) {
    const time = new Date(point.measuredAt).getTime();
    if (point.value !== null && time >= from) {
      points.push({ time, value: point.value, point });
    }
  }
  return points.sort((a, b) => a.time - b.time);
}

export function formatObservationValue(value: number, decimals: number | null): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: decimals ?? 2 });
}

const BAHIA_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export function formatObservationDate(time: number): string {
  return BAHIA_DATE.format(new Date(time));
}

/** "150/95" for blood pressure, "82,5" otherwise: the latest value of every line, joined. */
export function latestValueText(entry: EvolutionEntry, start: Date | null): string | null {
  const values = entry.lines.map((line) => chartPoints(line, start).at(-1));
  if (values.some((value) => value === undefined)) {
    return null;
  }
  return values
    .map((value) =>
      value === undefined ? "" : formatObservationValue(value.value, entry.decimals),
    )
    .join("/");
}

/** "Faixa de referência: 70–99 mg/dL", from the first line's range; `null` without one. */
export function referenceRangeText(entry: EvolutionEntry): string | null {
  const range = entry.lines[0]?.series.referenceRange ?? null;
  if (range === null) {
    return null;
  }
  const unit = unitLabel(entry.unit);
  const format = (value: number): string => formatObservationValue(value, entry.decimals);
  if (range.low !== null && range.high !== null) {
    return `${format(range.low)}–${format(range.high)} ${unit}`.trim();
  }
  if (range.low !== null) {
    return `≥ ${format(range.low)} ${unit}`.trim();
  }
  if (range.high !== null) {
    return `≤ ${format(range.high)} ${unit}`.trim();
  }
  return range.text;
}
