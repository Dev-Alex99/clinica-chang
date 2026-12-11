/**
 * Coded vital signs (spec 03, D2): each code maps to its LOINC code, its fixed UCUM unit and the
 * accepted range. They are the `VITAL` subset of the `observation_codes` catalog (spec 04, D2), whose
 * rows a test keeps equal to these definitions. The Zod `vitalsSchema` and the workspace inputs read
 * their ranges from here; the database checks them against the catalog.
 */
export const VITAL_SIGN_CODES = [
  "BP_SYSTOLIC",
  "BP_DIASTOLIC",
  "HEART_RATE",
  "RESPIRATORY_RATE",
  "TEMPERATURE",
  "SPO2",
  "WEIGHT",
  "HEIGHT",
  "CAPILLARY_GLUCOSE",
  "HEAD_CIRCUMFERENCE",
] as const;

export type VitalSignCode = (typeof VITAL_SIGN_CODES)[number];

export function isVitalSignCode(code: string): code is VitalSignCode {
  return VITAL_SIGN_CODES.some((known) => known === code);
}

/** Where a vital sign is measured: the reception triage or the signed consultation. */
export const VITAL_SIGN_SOURCES = ["TRIAGE", "CONSULTATION"] as const;

export type VitalSignSource = (typeof VITAL_SIGN_SOURCES)[number];

export function isVitalSignSource(source: string): source is VitalSignSource {
  return VITAL_SIGN_SOURCES.some((known) => known === source);
}

/** Key of a vital sign in the `vital_signs` snapshot of a prontuário (`vitalsSchema`). */
export type VitalsField =
  | "bpSystolic"
  | "bpDiastolic"
  | "heartRate"
  | "respiratoryRate"
  | "temperatureC"
  | "spo2"
  | "weightKg"
  | "heightCm"
  | "capillaryGlucoseMgDl"
  | "headCircumferenceCm";

export interface VitalSignDefinition {
  readonly loinc: string;
  readonly ucum: string;
  /** Inclusive bounds, the same in Zod and in the catalog's `min_plausible`/`max_plausible`. */
  readonly min: number;
  readonly max: number;
  /** Whole numbers only (pressures, rates, saturation, glucose). */
  readonly integer: boolean;
  readonly labelPt: string;
  readonly field: VitalsField;
}

export const VITAL_SIGN_DEFINITIONS: Readonly<Record<VitalSignCode, VitalSignDefinition>> = {
  BP_SYSTOLIC: {
    loinc: "8480-6",
    ucum: "mm[Hg]",
    min: 30,
    max: 350,
    integer: true,
    labelPt: "PA Sistólica (mmHg)",
    field: "bpSystolic",
  },
  BP_DIASTOLIC: {
    loinc: "8462-4",
    ucum: "mm[Hg]",
    min: 20,
    max: 250,
    integer: true,
    labelPt: "PA Diastólica (mmHg)",
    field: "bpDiastolic",
  },
  HEART_RATE: {
    loinc: "8867-4",
    ucum: "/min",
    min: 20,
    max: 300,
    integer: true,
    labelPt: "FC (bpm)",
    field: "heartRate",
  },
  RESPIRATORY_RATE: {
    loinc: "9279-1",
    ucum: "/min",
    min: 4,
    max: 80,
    integer: true,
    labelPt: "FR (irpm)",
    field: "respiratoryRate",
  },
  TEMPERATURE: {
    loinc: "8310-5",
    ucum: "Cel",
    min: 30,
    max: 45,
    integer: false,
    labelPt: "Temp. (°C)",
    field: "temperatureC",
  },
  SPO2: {
    loinc: "59408-5",
    ucum: "%",
    min: 50,
    max: 100,
    integer: true,
    labelPt: "SpO2 (%)",
    field: "spo2",
  },
  WEIGHT: {
    loinc: "29463-7",
    ucum: "kg",
    min: 0.2,
    max: 500,
    integer: false,
    labelPt: "Peso (kg)",
    field: "weightKg",
  },
  HEIGHT: {
    loinc: "8302-2",
    ucum: "cm",
    min: 20,
    max: 300,
    integer: false,
    labelPt: "Altura (cm)",
    field: "heightCm",
  },
  CAPILLARY_GLUCOSE: {
    loinc: "32016-8",
    ucum: "mg/dL",
    min: 10,
    max: 1000,
    integer: true,
    labelPt: "Glicemia capilar (mg/dL)",
    field: "capillaryGlucoseMgDl",
  },
  HEAD_CIRCUMFERENCE: {
    loinc: "9843-4",
    ucum: "cm",
    min: 20,
    max: 70,
    integer: false,
    labelPt: "Perímetro cefálico (cm)",
    field: "headCircumferenceCm",
  },
};

export interface VitalSignValue {
  readonly code: VitalSignCode;
  readonly value: number;
  readonly unit: string;
}

/**
 * The measurements of a `vital_signs` snapshot, one per filled value, in code order. A value
 * that is not a number in its code's range is left out; the signed snapshot still holds it.
 */
export function measurementsFromVitals(
  vitals: Readonly<Record<string, unknown>> | null,
): VitalSignValue[] {
  if (vitals === null) {
    return [];
  }
  const values: VitalSignValue[] = [];
  for (const code of VITAL_SIGN_CODES) {
    const definition = VITAL_SIGN_DEFINITIONS[code];
    const value = vitals[definition.field];
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= definition.min &&
      value <= definition.max
    ) {
      values.push({ code, value, unit: definition.ucum });
    }
  }
  return values;
}

/** BMI in kg/m², one decimal; `null` without both weight and height. Never stored (D2). */
export function bodyMassIndex(
  weightKg: number | null | undefined,
  heightCm: number | null | undefined,
): number | null {
  if (
    weightKg === null ||
    weightKg === undefined ||
    heightCm === null ||
    heightCm === undefined ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  return Number.isFinite(bmi) ? Math.round(bmi * 10) / 10 : null;
}

/** Head circumference is asked only before the second birthday, on the clinic's date (`YYYY-MM-DD`). */
export function isUnderTwoYearsOld(birthDateIso: string, todayIso: string): boolean {
  const match = /^(\d{4})-(\d{2}-\d{2})$/.exec(birthDateIso);
  if (match === null) {
    return false;
  }
  const secondBirthday = `${String(Number(match[1]) + 2).padStart(4, "0")}-${match[2]}`;
  return todayIso < secondBirthday;
}
