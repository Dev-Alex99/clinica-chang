import type { ObservationInterpretation } from "./observation-codes";

/**
 * Critical (panic) limits of the lab analytes (ticket 21, L3): a value on or beyond one reads
 * `CRITICAL_LOW` / `CRITICAL_HIGH` ("Crítico"), whatever range the lab printed, and the order stands
 * out in the inbox and the patient summary. No server dependencies: the result table imports it.
 *
 * PENDENTE DE VALIDAÇÃO CLÍNICA (Dra. Adalfa, checklist L3). Conservative adult limits: each is the
 * mean limit reported by US medical centers (Kost GJ. Critical limits for urgent clinician
 * notification at US medical centers. JAMA 1990;263:704-7), rounded towards alerting earlier where
 * the mean is not a round number. The limits are inclusive (≤ below, ≥ above), as Mayo Clinic
 * Laboratories writes them, and potassium alerts from 6,0 mmol/L (Mayo, Brown Health) rather than
 * Kost's 6,2: decided 2026-12-16 towards more alerts, revisable by Dra. Adalfa. INR and neutrophils, absent from Kost, follow the critical value
 * lists reviewed by Dighe AS et al. (Analysis of laboratory critical value reporting at a large
 * academic medical center. Am J Clin Pathol 2006;125:758-64). They apply at every age, because a
 * missed panic value costs more than a needless alert; paediatric limits differ (a neonate's
 * haemoglobin, for one) and are part of the same pending validation.
 */

export interface LabCriticalLimits {
  /** A value at or below this is `CRITICAL_LOW`; `null` without a low panic value. */
  readonly below: number | null;
  /** A value at or above this is `CRITICAL_HIGH`; `null` without a high panic value. */
  readonly above: number | null;
  readonly source: string;
}

const KOST_1990 =
  "Kost GJ, JAMA 1990;263:704-7 (média dos centros, arredondada para alertar antes)";
const DIGHE_2006 = "Dighe AS et al., Am J Clin Pathol 2006;125:758-64";
const POTASSIUM_2026 =
  "Kost GJ, JAMA 1990;263:704-7 (2,8); Mayo Clinic Laboratories e Brown Health (≥ 6,0), decidido em 16/12/2026";

const LIMITS: Readonly<Record<string, LabCriticalLimits>> = {
  // Kost: 2,8 e 6,2 mmol/L; acima, ≥ 6,0 (Mayo, Brown Health), decidido em 16/12/2026.
  POTASSIUM: { below: 2.8, above: 6.0, source: POTASSIUM_2026 },
  // Kost: 120 e 160 mmol/L.
  SODIUM: { below: 120, above: 160, source: KOST_1990 },
  // Kost: 46 e 484 mg/dL.
  GLUCOSE_FASTING: { below: 50, above: 400, source: KOST_1990 },
  // Kost: 6,6 e 19,9 g/dL.
  HEMOGLOBIN: { below: 7, above: 20, source: KOST_1990 },
  // Kost: 37 e 910 mil/µL.
  PLATELETS: { below: 50, above: 900, source: KOST_1990 },
  // Kost: 2,0 e 37 mil/µL.
  LEUKOCYTES: { below: 2, above: 30, source: KOST_1990 },
  // Kost: 7,4 mg/dL.
  CREATININE: { below: null, above: 7, source: KOST_1990 },
  // Neutropenia grave: < 500/µL.
  NEUTROPHILS: { below: 0.5, above: null, source: DIGHE_2006 },
  // Listas de 4,5 a 5,0: a mais baixa.
  INR: { below: null, above: 4.5, source: DIGHE_2006 },
};

/** The panic limits of an analyte, `null` when it has none. */
export function labCriticalLimits(code: string): LabCriticalLimits | null {
  return LIMITS[code] ?? null;
}

/** `CRITICAL_LOW` / `CRITICAL_HIGH` for a value on or beyond a panic limit, otherwise `null`. */
export function criticalInterpretation(
  value: number,
  limits: LabCriticalLimits | null,
): ObservationInterpretation | null {
  if (limits === null) {
    return null;
  }
  if (limits.below !== null && value <= limits.below) {
    return "CRITICAL_LOW";
  }
  if (limits.above !== null && value >= limits.above) {
    return "CRITICAL_HIGH";
  }
  return null;
}

/** Interpretations of a value beyond a panic limit: "Crítico". */
export const CRITICAL_INTERPRETATIONS = [
  "CRITICAL_LOW",
  "CRITICAL_HIGH",
] as const satisfies readonly ObservationInterpretation[];

/** "Crítico": a value beyond a panic limit (ticket 21, L3). */
export function isCriticalInterpretation(
  interpretation: ObservationInterpretation | null,
): boolean {
  return interpretation === "CRITICAL_LOW" || interpretation === "CRITICAL_HIGH";
}

/** 422 code when reviewing an exam order with an active critical value without acknowledgment (T-LAB-6). */
export const CRITICAL_VALUES_NOT_ACKNOWLEDGED = "CRITICAL_VALUES_NOT_ACKNOWLEDGED" as const;

export const CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR =
  "Este resultado tem valor crítico: confirme que tomou ciência antes de marcar como revisado.";

export const CRITICAL_VALUES_CONFIRM_LABEL_PT_BR = "Tomei ciência do valor crítico";
