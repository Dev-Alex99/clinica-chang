import {
  CERVICAL_SCREENING_RESULT_ANSWERS,
  MAMMOGRAPHY_BIRADS_ANSWERS,
} from "@/lib/clinical/gynecology-history-codes";
import type { ObservationCodeAnswer } from "@/lib/clinical/observation-codes";
import type { FormPatientContext, FormValues } from "./form-definition";

/**
 * Screening reminders of the Ginecologia/Obstetrícia form (spec 04, D6): a preventivo or a
 * mammography that is due for the patient's age, read from the form's last-exam dates. Shown to the
 * doctor, never stored. The table is PENDING clinical validation (Dra. Adalfa).
 */

export type ScreeningKind = "CERVICAL" | "MAMMOGRAPHY";

interface ScreeningRule {
  readonly screening: ScreeningKind;
  readonly namePt: string;
  /** Words agreeing in gender with the exam's name (pt-BR). */
  readonly recommendedPt: string;
  readonly overduePt: string;
  readonly lastPt: string;
  /** The form field holding the date of the last exam. */
  readonly lastDateField: string;
  /** The form field holding the result of the last exam, its answers and the routine ones. */
  readonly lastResultField: string;
  readonly resultAnswers: readonly ObservationCodeAnswer[];
  readonly routineResults: readonly string[];
  /** Inclusive ages, in whole years. */
  readonly minAgeYears: number;
  readonly maxAgeYears: number;
  readonly intervalYears: number;
  /** When the interval starts to apply, if not from the first exam (pt-BR, after the interval). */
  readonly intervalConditionPt: string | null;
  readonly source: string;
}

export const GYNECOLOGY_SCREENING_RULES: readonly ScreeningRule[] = [
  {
    screening: "CERVICAL",
    namePt: "Preventivo",
    recommendedPt: "recomendado",
    overduePt: "vencido",
    lastPt: "último",
    lastDateField: "lastCervicalScreeningDate",
    lastResultField: "lastCervicalScreeningResult",
    resultAnswers: CERVICAL_SCREENING_RESULT_ANSWERS,
    routineResults: ["NILM"],
    minAgeYears: 25,
    maxAgeYears: 64,
    intervalYears: 3,
    // INCA: the first two exams one year apart; every 3 years once both are normal (review N23).
    // The form records only the last exam, so the reminder states the condition for the doctor.
    intervalConditionPt: "após os dois primeiros com intervalo de 1 ano e normais",
    source:
      "INCA, Diretrizes Brasileiras para o Rastreamento do Câncer do Colo do Útero, 2ª ed. (2016)",
  },
  {
    screening: "MAMMOGRAPHY",
    namePt: "Mamografia",
    recommendedPt: "recomendada",
    overduePt: "vencida",
    lastPt: "última",
    lastDateField: "lastMammographyDate",
    lastResultField: "lastMammographyBirads",
    resultAnswers: MAMMOGRAPHY_BIRADS_ANSWERS,
    routineResults: ["BIRADS_1", "BIRADS_2"],
    minAgeYears: 50,
    maxAgeYears: 74,
    intervalYears: 2,
    intervalConditionPt: null,
    source:
      "INCA, Diretrizes para a Detecção Precoce do Câncer de Mama (2015); Ministério da Saúde (2025), 50 a 74 anos",
  },
];

export interface ScreeningReminder {
  readonly screening: ScreeningKind;
  /**
   * `NEVER`: no last exam recorded; `OVERDUE`: the interval since the last one has passed;
   * `ABNORMAL`: the last result leaves routine screening (audit 2026-12-16), at any age.
   */
  readonly reason: "NEVER" | "OVERDUE" | "ABNORMAL";
  readonly messagePt: string;
}

const MS_PER_DAY = 86_400_000;

function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00Z`);
}

function isoDatePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}

/** Whole years from `from` to `to` (ISO calendar dates). */
function wholeYearsBetween(from: Date, to: Date): number {
  const years = to.getUTCFullYear() - from.getUTCFullYear();
  const beforeAnniversary =
    to.getUTCMonth() < from.getUTCMonth() ||
    (to.getUTCMonth() === from.getUTCMonth() && to.getUTCDate() < from.getUTCDate());
  return beforeAnniversary ? years - 1 : years;
}

/**
 * A last result outside routine screening (an altered cytology, BI-RADS 0 or 3–6): it has its own
 * management (INCA 2016 and Portaria Conjunta SAES/SECTICS nº 13/2025; ACR BI-RADS v2025), so
 * the routine interval no longer applies. `null` for a routine or missing result.
 */
function abnormalResultReminder(rule: ScreeningRule, values: FormValues): ScreeningReminder | null {
  const result = values[rule.lastResultField];
  if (typeof result !== "string" || rule.routineResults.includes(result)) {
    return null;
  }
  const label = rule.resultAnswers.find((answer) => answer.code === result)?.labelPt ?? result;
  const last = values[rule.lastDateField];
  const when = typeof last === "string" ? ` em ${isoDatePtBr(last)}` : "";
  return {
    screening: rule.screening,
    reason: "ABNORMAL",
    messagePt: `${rule.namePt}: último resultado alterado (${label})${when}. O intervalo de rastreamento de rotina não se aplica: seguir a conduta específica para o resultado.`,
  };
}

/**
 * The screenings due on `referenceDate` (`AAAA-MM-DD`): within the age band, with no last exam or
 * with the interval since it reached. Never for a male patient.
 */
export function overdueScreenings(
  values: FormValues,
  patient: FormPatientContext,
  referenceDate: string,
): ScreeningReminder[] {
  if (patient.sex === "MALE") {
    return [];
  }
  const today = utcDate(referenceDate);
  const birth = new Date(today.getTime() - patient.ageDays * MS_PER_DAY);
  const ageYears = wholeYearsBetween(birth, today);
  return GYNECOLOGY_SCREENING_RULES.flatMap((rule): ScreeningReminder[] => {
    const abnormal = abnormalResultReminder(rule, values);
    if (abnormal !== null) {
      return [abnormal];
    }
    if (ageYears < rule.minAgeYears || ageYears > rule.maxAgeYears) {
      return [];
    }
    const condition = rule.intervalConditionPt === null ? "" : `, ${rule.intervalConditionPt}`;
    const recommendation = `${rule.recommendedPt} a cada ${rule.intervalYears} anos${condition} (${rule.minAgeYears} a ${rule.maxAgeYears} anos).`;
    const last = values[rule.lastDateField];
    if (typeof last !== "string") {
      return [
        {
          screening: rule.screening,
          reason: "NEVER",
          messagePt: `${rule.namePt} sem registro: ${recommendation}`,
        },
      ];
    }
    if (wholeYearsBetween(utcDate(last), today) < rule.intervalYears) {
      return [];
    }
    return [
      {
        screening: rule.screening,
        reason: "OVERDUE",
        messagePt: `${rule.namePt} ${rule.overduePt}: ${rule.lastPt} em ${isoDatePtBr(last)}, ${recommendation}`,
      },
    ];
  });
}
