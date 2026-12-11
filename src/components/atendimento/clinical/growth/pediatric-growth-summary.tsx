"use client";

import { useId } from "react";
import type { FormPatientContext, FormValues } from "@/lib/clinical/forms/form-definition";
import {
  assessPediatricGrowth,
  formatAgeDaysPtBr,
  formatPercentilePtBr,
  formatZScorePtBr,
  GROWTH_INDICATOR_LABELS,
  PRETERM_CURVES_ADVICE_PT_BR,
} from "@/lib/clinical/pediatric-growth";
import type {
  GrowthAge,
  GrowthMeasurements,
  GrowthRow,
  LengthPosition,
} from "@/lib/clinical/pediatric-growth";
import { useWhoGrowth } from "./who-growth-loader";

const NUMBER = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const UNITS: Readonly<Record<GrowthRow["indicator"], string>> = {
  WEIGHT_FOR_AGE: "kg",
  LENGTH_HEIGHT_FOR_AGE: "cm",
  BMI_FOR_AGE: "kg/m²",
  HEAD_CIRCUMFERENCE_FOR_AGE: "cm",
};

/** "10 semanas", "9 semanas e 3 dias". */
function weeksAndDaysPtBr(days: number): string {
  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  const weeksText = `${weeks} ${weeks === 1 ? "semana" : "semanas"}`;
  return rest === 0 ? weeksText : `${weeksText} e ${rest} ${rest === 1 ? "dia" : "dias"}`;
}

function numberOrNull(value: FormValues[string]): number | null {
  return typeof value === "number" ? value : null;
}

function positionOf(value: FormValues[string]): LengthPosition | null {
  return value === "RECUMBENT" || value === "STANDING" ? value : null;
}

interface PediatricGrowthSummaryProps {
  readonly patient: FormPatientContext;
  /** The consultation's weight, length/height and head circumference, from "Sinais vitais". */
  readonly measurements: GrowthMeasurements;
  /** The Pediatria form's values: gestational age at birth and the measuring position. */
  readonly values: FormValues;
}

/**
 * Pediatria's growth summary (spec 04, D6; OD7): age (corrected for a preterm child up to two
 * years), and the z-score and percentile of each measurement of this consultation on the WHO
 * curves. Computed on screen, never stored; the WHO tables load only once there is a measurement.
 * Pending clinical validation (Dra. Adalfa).
 */
export function PediatricGrowthSummary({
  patient,
  measurements,
  values,
}: PediatricGrowthSummaryProps) {
  const headingId = useId();
  const growthSex = patient.sex === "MALE" || patient.sex === "FEMALE";
  const measured =
    measurements.weightKg !== null ||
    measurements.lengthHeightCm !== null ||
    measurements.headCircumferenceCm !== null;
  const state = useWhoGrowth(growthSex && measured);

  let body;
  if (!growthSex) {
    body = (
      <p className="text-xs text-neutral-900/80">
        As curvas da OMS são publicadas por sexo; sem sexo biológico masculino ou feminino não há
        escore Z.
      </p>
    );
  } else if (!measured) {
    body = (
      <p className="text-xs text-neutral-900/80">
        Registre peso, comprimento/estatura ou perímetro cefálico em Sinais vitais para ver o escore
        Z e o percentil.
      </p>
    );
  } else if (state.kind === "error") {
    body = (
      <p role="alert" className="text-xs text-danger-800">
        Não foi possível carregar as curvas da OMS.
      </p>
    );
  } else if (state.kind !== "ready") {
    body = (
      <p role="status" className="text-xs text-neutral-900/80">
        Carregando curvas da OMS...
      </p>
    );
  } else {
    const assessment = assessPediatricGrowth(state.who, {
      sex: patient.sex,
      chronologicalAgeDays: patient.ageDays,
      birth: {
        weeks: numberOrNull(values["gestationalAgeWeeks"]),
        days: numberOrNull(values["gestationalAgeDays"]),
      },
      position: positionOf(values["lengthPosition"]),
      measurements,
    });
    const { age, rows } = assessment;
    body =
      age.status === "PRETERM_CURVES" ? (
        <PretermCurvesNotice age={age} />
      ) : (
        <WhoGrowthTable age={age} rows={rows} />
      );
  }

  return (
    <section aria-labelledby={headingId} className="rounded-xl border border-neutral-100 p-3">
      <h4 id={headingId} className="mb-1.5 text-xs font-bold text-neutral-900">
        Crescimento (curvas da OMS)
      </h4>
      {body}
      <p className="mt-1.5 text-[11px] text-neutral-900/70">
        Fonte: OMS, Child Growth Standards (2006) e Growth Reference 5–19 anos (2007). Cálculo
        pendente de validação clínica.
      </p>
    </section>
  );
}

/** A preterm child the WHO curves do not cover yet (review I9): no z-score, the preterm curves instead. */
function PretermCurvesNotice({
  age,
}: {
  readonly age: Extract<GrowthAge, { status: "PRETERM_CURVES" }>;
}) {
  const detail =
    age.reason === "BEFORE_TERM_EQUIVALENT"
      ? `faltam ${formatAgeDaysPtBr(age.prematurityDays - age.chronologicalAgeDays)} para o termo corrigido (prematuridade de ${weeksAndDaysPtBr(age.prematurityDays)})`
      : "idade gestacional ao nascer abaixo de 22 semanas, fora da faixa da idade corrigida";
  const title =
    age.reason === "BEFORE_TERM_EQUIVALENT"
      ? "Antes do termo corrigido"
      : "Correção de idade não aplicável";
  return (
    <p role="note" className="text-xs text-warning-900">
      {`Idade: ${formatAgeDaysPtBr(age.chronologicalAgeDays)}. ${title}: ${PRETERM_CURVES_ADVICE_PT_BR}; ${detail}. Sem escore Z da OMS.`}
    </p>
  );
}

interface WhoGrowthTableProps {
  readonly age: Extract<GrowthAge, { status: "WHO" }>;
  readonly rows: readonly GrowthRow[];
}

function WhoGrowthTable({ age, rows }: WhoGrowthTableProps) {
  const { corrected } = age;
  return (
    <div className="space-y-2">
      <p className="text-xs text-neutral-900">
        {`Idade: ${formatAgeDaysPtBr(age.chronologicalAgeDays)}`}
        {corrected !== null &&
          ` · Idade corrigida: ${formatAgeDaysPtBr(corrected.correctedAgeDays)} (prematuridade de ${weeksAndDaysPtBr(corrected.prematurityDays)})`}
      </p>
      <table className="w-full text-left text-xs text-neutral-900">
        <caption className="sr-only">Escore Z e percentil das medidas desta consulta</caption>
        <thead>
          <tr className="border-b border-neutral-200">
            <th scope="col" className="py-1 pr-2 font-semibold">
              Indicador
            </th>
            <th scope="col" className="py-1 pr-2 font-semibold">
              Valor
            </th>
            <th scope="col" className="py-1 pr-2 font-semibold">
              Escore Z
            </th>
            <th scope="col" className="py-1 font-semibold">
              Percentil
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.indicator} className="border-b border-neutral-100 last:border-0">
              <th scope="row" className="py-1 pr-2 font-normal">
                {GROWTH_INDICATOR_LABELS[row.indicator]}
              </th>
              <td className="py-1 pr-2 tabular-nums">
                {`${NUMBER.format(row.value)} ${UNITS[row.indicator]}`}
                {row.adjusted && (
                  <span className="text-[11px] text-neutral-900/80"> (ajustado pela posição)</span>
                )}
              </td>
              <td className="py-1 pr-2 tabular-nums">
                {row.result.status === "OK"
                  ? formatZScorePtBr(row.result.zScore)
                  : "Fora da tabela"}
              </td>
              <td className="py-1 tabular-nums">
                {row.result.status === "OK" ? formatPercentilePtBr(row.result.percentile) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
