import type { VitalSignCode } from "./vital-sign-codes";

/**
 * Visual cues on a queue row and in the summary header for an altered triage value (spec 03, D3).
 * They are not clinical alerts: they only draw the doctor's eye.
 */
export const VITAL_FLAGS = [
  "BP_HIGH",
  "BP_LOW",
  "FEVER",
  "SPO2_LOW",
  "TACHYCARDIA",
  "BRADYCARDIA",
  "HYPERGLYCEMIA",
  "HYPOGLYCEMIA",
] as const;

export type VitalFlag = (typeof VITAL_FLAGS)[number];

export const VITAL_FLAG_LABELS: Readonly<Record<VitalFlag, string>> = {
  BP_HIGH: "PA elevada",
  BP_LOW: "PA baixa",
  FEVER: "Febre",
  SPO2_LOW: "SpO₂ baixa",
  TACHYCARDIA: "Taquicardia",
  BRADYCARDIA: "Bradicardia",
  HYPERGLYCEMIA: "Hiperglicemia",
  HYPOGLYCEMIA: "Hipoglicemia",
};

export type VitalValues = Readonly<Partial<Record<VitalSignCode, number>>>;

export interface VitalFlagRule {
  readonly flag: VitalFlag;
  /** Every threshold awaits validation by the clinic's medical lead (Dra. Adalfa). */
  readonly clinicalValidation: "PENDING";
  readonly applies: (values: VitalValues) => boolean;
}

function atLeast(value: number | undefined, threshold: number): boolean {
  return value !== undefined && value >= threshold;
}

function below(value: number | undefined, threshold: number): boolean {
  return value !== undefined && value < threshold;
}

/** The thresholds, in display order. Conservative values pending clinical validation. */
export const VITAL_FLAG_RULES: readonly VitalFlagRule[] = [
  {
    flag: "BP_HIGH",
    clinicalValidation: "PENDING",
    applies: (values) => atLeast(values.BP_SYSTOLIC, 140) || atLeast(values.BP_DIASTOLIC, 90),
  },
  {
    flag: "BP_LOW",
    clinicalValidation: "PENDING",
    applies: (values) => below(values.BP_SYSTOLIC, 90),
  },
  {
    flag: "FEVER",
    clinicalValidation: "PENDING",
    applies: (values) => atLeast(values.TEMPERATURE, 37.8),
  },
  { flag: "SPO2_LOW", clinicalValidation: "PENDING", applies: (values) => below(values.SPO2, 94) },
  {
    flag: "TACHYCARDIA",
    clinicalValidation: "PENDING",
    applies: (values) => values.HEART_RATE !== undefined && values.HEART_RATE > 100,
  },
  {
    // Audit 2026-12-16: 2018 ACC/AHA/HRS bradycardia guideline, sinus bradycardia < 50 bpm.
    flag: "BRADYCARDIA",
    clinicalValidation: "PENDING",
    applies: (values) => below(values.HEART_RATE, 50),
  },
  {
    flag: "HYPERGLYCEMIA",
    clinicalValidation: "PENDING",
    applies: (values) => atLeast(values.CAPILLARY_GLUCOSE, 200),
  },
  {
    // Audit 2026-12-16: ADA Standards of Care, section 6, level 1 hypoglycemia < 70 mg/dL.
    flag: "HYPOGLYCEMIA",
    clinicalValidation: "PENDING",
    applies: (values) => below(values.CAPILLARY_GLUCOSE, 70),
  },
];

/** The flags the current values raise, in {@link VITAL_FLAG_RULES} order. */
export function vitalFlagsOf(values: VitalValues): VitalFlag[] {
  return VITAL_FLAG_RULES.filter((rule) => rule.applies(values)).map((rule) => rule.flag);
}
