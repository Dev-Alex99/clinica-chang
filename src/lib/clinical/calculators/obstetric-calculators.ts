import type { CalculatorResult } from "./calculator-result";

/**
 * Obstetric calculators (spec 04, D5, D6 and D8): gestational age (GA) and estimated due date
 * (EDD) from the last menstrual period, GA from the crown-rump length, GA from fetal biometry and
 * estimated fetal weight. Pure and stateless; units are explicit in every name.
 *
 * Every formula, coefficient and validity interval is pending clinical validation (Dra. Adalfa).
 * Sources are cited next to each function and in docs/02.
 */

export interface GestationalAge {
  readonly totalDays: number;
  readonly weeks: number;
  readonly days: number;
}

const MS_PER_DAY = 86_400_000;

function gestationalAgeOfDays(totalDays: number): GestationalAge {
  return { totalDays, weeks: Math.floor(totalDays / 7), days: totalDays % 7 };
}

/** A strict `YYYY-MM-DD` Gregorian date as its UTC day number, or `null` if it is not a real date. */
function utcDayNumber(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return time / MS_PER_DAY;
}

function isoDateOfDayNumber(dayNumber: number): string {
  return new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Naegele's rule as a fixed span: a term pregnancy lasts 280 days (40w0d) from the LMP. */
export const NAEGELE_PREGNANCY_DAYS = 280;
/** GA by LMP is shown up to 44w0d; an older LMP is more likely a wrong date than a pregnancy. */
export const LMP_MAX_GESTATIONAL_AGE_DAYS = 308;

export interface LmpInput {
  /** First day of the last menstrual period (DUM), `YYYY-MM-DD`. */
  readonly lmp: string;
  /** The day the GA is computed for (the consultation date, America/Bahia), `YYYY-MM-DD`. */
  readonly referenceDate: string;
}

export interface LmpDating {
  readonly gestationalAge: GestationalAge;
  /** Estimated due date (DPP), `YYYY-MM-DD`. */
  readonly estimatedDueDate: string;
}

/**
 * GA and EDD from the LMP (Naegele's rule).
 *
 * Source: Naegele FC, *Lehrbuch der Geburtshülfe*, 1830, in the form used by the American College
 * of Obstetricians and Gynecologists (Committee Opinion 700, 2017): EDD = LMP + 280 days. Day
 * arithmetic counts leap days; the calendar form ("+7 days, −3 months, +1 year", Brazilian
 * Ministry of Health, *Cadernos de Atenção Básica* 32, 2012) can differ by up to 3 days.
 * An LMP after the reference date, or more than 44w0d before it, is out of range.
 */
export function gestationalAgeByLmp(
  input: LmpInput,
): CalculatorResult<LmpDating, "lmp" | "referenceDate"> {
  const lmpDay = utcDayNumber(input.lmp);
  if (lmpDay === null) return { status: "INVALID_INPUT", input: "lmp" };
  const referenceDay = utcDayNumber(input.referenceDate);
  if (referenceDay === null) return { status: "INVALID_INPUT", input: "referenceDate" };

  const totalDays = referenceDay - lmpDay;
  if (totalDays < 0 || totalDays > LMP_MAX_GESTATIONAL_AGE_DAYS) {
    return {
      status: "OUT_OF_RANGE",
      input: "lmp",
      min: 0,
      max: LMP_MAX_GESTATIONAL_AGE_DAYS,
      unit: "d",
    };
  }
  return {
    status: "OK",
    value: {
      gestationalAge: gestationalAgeOfDays(totalDays),
      estimatedDueDate: isoDateOfDayNumber(lmpDay + NAEGELE_PREGNANCY_DAYS),
    },
  };
}

interface ValidityInterval {
  readonly min: number;
  readonly max: number;
}

/** `null` when `value` is usable, else the result that explains why not (never extrapolates). */
function measurementRefusal<Input extends string>(
  input: Input,
  value: number,
  interval: ValidityInterval,
): CalculatorResult<never, Input> | null {
  if (!Number.isFinite(value)) return { status: "INVALID_INPUT", input };
  if (value < interval.min || value > interval.max) {
    return { status: "OUT_OF_RANGE", input, min: interval.min, max: interval.max, unit: "mm" };
  }
  return null;
}

/**
 * CRL validity, in mm. 84 mm (14+1) is the upper limit for CRL dating (BMUS 2009; NICE NG201,
 * where CRL 45–84 mm = 11+2 to 14+1); the 10 mm (7+1) floor is a conservative choice.
 */
export const CROWN_RUMP_LENGTH_RANGE_MM: ValidityInterval = { min: 10, max: 84 };

export interface CrownRumpLengthInput {
  readonly crownRumpLengthMm: number;
}

/**
 * GA from the crown-rump length (CCN).
 *
 * Source: Robinson HP, Fleming JEE. A critical evaluation of sonar "crown-rump length"
 * measurements. *Br J Obstet Gynaecol* 1975;82(9):702–710, with the 1.037 velocity correction
 * adopted by the British Medical Ultrasound Society (Loughna P et al., *Ultrasound* 2009;17(3):
 * 161–167): GA (days) = 8.052 × √(1.037 × CRL mm) + 23.73, rounded to the nearest day.
 */
export function gestationalAgeByCrownRumpLength(
  input: CrownRumpLengthInput,
): CalculatorResult<GestationalAge, "crownRumpLengthMm"> {
  const refusal = measurementRefusal(
    "crownRumpLengthMm",
    input.crownRumpLengthMm,
    CROWN_RUMP_LENGTH_RANGE_MM,
  );
  if (refusal !== null) return refusal;
  const days = 8.052 * Math.sqrt(1.037 * input.crownRumpLengthMm) + 23.73;
  return { status: "OK", value: gestationalAgeOfDays(Math.round(days)) };
}

export const FETAL_BIOMETRY_PARAMETERS = ["BPD", "HC", "AC", "FL"] as const;
/** Biparietal diameter (DBP), head circumference (CC), abdominal circumference (CA), femur length (CF). */
export type FetalBiometryParameter = (typeof FETAL_BIOMETRY_PARAMETERS)[number];

/**
 * Hadlock's single-parameter regressions, in cm → weeks, and the validity interval of each one in
 * mm: the whole millimetres whose GA lies within 14–42 weeks, the span of the study population.
 */
const HADLOCK_BIOMETRY: Readonly<
  Record<
    FetalBiometryParameter,
    { readonly rangeMm: ValidityInterval; readonly weeks: (cm: number) => number }
  >
> = {
  BPD: { rangeMm: { min: 24, max: 101 }, weeks: (cm) => 9.54 + 1.482 * cm + 0.1676 * cm ** 2 },
  HC: { rangeMm: { min: 90, max: 357 }, weeks: (cm) => 8.96 + 0.54 * cm + 0.0003 * cm ** 3 },
  AC: { rangeMm: { min: 76, max: 380 }, weeks: (cm) => 8.14 + 0.753 * cm + 0.0036 * cm ** 2 },
  FL: { rangeMm: { min: 14, max: 82 }, weeks: (cm) => 10.35 + 2.46 * cm + 0.17 * cm ** 2 },
};

function gestationalAgeOfWeeks(weeks: number): GestationalAge {
  return gestationalAgeOfDays(Math.round(weeks * 7));
}

export interface FetalBiometryInput {
  readonly parameter: FetalBiometryParameter;
  readonly valueMm: number;
}

/**
 * GA from a single biometric measurement, rounded to the nearest day.
 *
 * Source: Hadlock FP, Deter RL, Harrist RB, Park SK. Estimating fetal age: computer-assisted
 * analysis of multiple fetal growth parameters. *Radiology* 1984;152(2):497–501 (coefficients for
 * BPD, HC, AC and FL in cm, GA in weeks).
 */
export function gestationalAgeByFetalBiometry(
  input: FetalBiometryInput,
): CalculatorResult<GestationalAge, "valueMm"> {
  const formula = HADLOCK_BIOMETRY[input.parameter];
  const refusal = measurementRefusal("valueMm", input.valueMm, formula.rangeMm);
  if (refusal !== null) return refusal;
  return { status: "OK", value: gestationalAgeOfWeeks(formula.weeks(input.valueMm / 10)) };
}

export interface FetalBiometry {
  readonly biparietalDiameterMm: number;
  readonly headCircumferenceMm: number;
  readonly abdominalCircumferenceMm: number;
  readonly femurLengthMm: number;
}

type FetalBiometryField = keyof FetalBiometry;

const BIOMETRY_FIELD_PARAMETERS: readonly (readonly [
  FetalBiometryField,
  FetalBiometryParameter,
])[] = [
  ["biparietalDiameterMm", "BPD"],
  ["headCircumferenceMm", "HC"],
  ["abdominalCircumferenceMm", "AC"],
  ["femurLengthMm", "FL"],
];

/** The first measurement outside its Hadlock validity interval, as the result to return. */
function biometryRefusal(
  biometry: FetalBiometry,
): CalculatorResult<never, FetalBiometryField> | null {
  for (const [field, parameter] of BIOMETRY_FIELD_PARAMETERS) {
    const refusal = measurementRefusal(field, biometry[field], HADLOCK_BIOMETRY[parameter].rangeMm);
    if (refusal !== null) return refusal;
  }
  return null;
}

/**
 * GA from BPD, HC, AC and FL together, rounded to the nearest day. Every coefficient is positive,
 * so with each measurement inside its interval the result stays inside 14–42 weeks.
 *
 * Source: Hadlock et al., *Radiology* 1984;152(2):497–501:
 * GA (weeks) = 10.85 + 0.060·HC·FL + 0.6700·BPD + 0.1680·AC (cm).
 */
export function gestationalAgeByCombinedBiometry(
  biometry: FetalBiometry,
): CalculatorResult<GestationalAge, FetalBiometryField> {
  const refusal = biometryRefusal(biometry);
  if (refusal !== null) return refusal;
  const [bpd, hc, ac, fl] = centimetresOf(biometry);
  return {
    status: "OK",
    value: gestationalAgeOfWeeks(10.85 + 0.06 * hc * fl + 0.67 * bpd + 0.168 * ac),
  };
}

function centimetresOf(biometry: FetalBiometry): readonly [number, number, number, number] {
  return [
    biometry.biparietalDiameterMm / 10,
    biometry.headCircumferenceMm / 10,
    biometry.abdominalCircumferenceMm / 10,
    biometry.femurLengthMm / 10,
  ];
}

export interface EstimatedFetalWeight {
  readonly grams: number;
}

/**
 * Estimated fetal weight from BPD, HC, AC and FL (Hadlock's four-parameter model, "Hadlock IV"),
 * rounded to the gram. Each measurement must lie in its Hadlock GA validity interval.
 *
 * Source: Hadlock FP, Harrist RB, Sharman RS, Deter RL, Park SK. Estimation of fetal weight with
 * the use of head, body, and femur measurements — a prospective study. *Am J Obstet Gynecol*
 * 1985;151(3):333–337: log10(EFW g) = 1.3596 − 0.00386·AC·FL + 0.0064·HC + 0.00061·BPD·AC
 * + 0.0424·AC + 0.174·FL (cm).
 */
export function estimatedFetalWeightByHadlock(
  biometry: FetalBiometry,
): CalculatorResult<EstimatedFetalWeight, FetalBiometryField> {
  const refusal = biometryRefusal(biometry);
  if (refusal !== null) return refusal;
  const [bpd, hc, ac, fl] = centimetresOf(biometry);
  const log10Grams =
    1.3596 - 0.00386 * ac * fl + 0.0064 * hc + 0.00061 * bpd * ac + 0.0424 * ac + 0.174 * fl;
  return { status: "OK", value: { grams: Math.round(10 ** log10Grams) } };
}
