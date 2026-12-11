/**
 * Values that are possible in the analyte's unit but far more likely typed from a report in another
 * unit (ticket 21, L2): the result table warns beside the field and asks the doctor to confirm
 * before saving. They never block: a real hypoglycaemia of 25 mg/dL is confirmed and saved. No
 * server dependencies: the result table imports it.
 *
 * PENDENTE DE VALIDAÇÃO CLÍNICA (Dra. Adalfa, checklist L2). Conversion factors: SI units of the
 * Tietz Clinical Guide to Laboratory Tests (glucose 18; cholesterol 38,67; triglycerides 88,57;
 * creatinine 88,4; urea 6,0; bilirubin 17,1; 25-OH-vitamin D 2,5; free T4 12,87). Each window
 * starts where the value converted from the other unit lands, and stays inside the plausible range.
 */

interface LabUnitCheck {
  /** Below this the value reads like the other unit. */
  readonly below?: number;
  /** Above this the value reads like the other unit. */
  readonly above?: number;
  /** What the doctor should check, in pt-BR. */
  readonly messagePt: string;
}

const CHECKS: Readonly<Record<string, LabUnitCheck>> = {
  GLUCOSE_FASTING: {
    below: 30,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 18 mg/dL)",
  },
  CHOLESTEROL_TOTAL: {
    below: 40,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 38,67 mg/dL)",
  },
  HDL: {
    below: 10,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 38,67 mg/dL)",
  },
  LDL: {
    below: 15,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 38,67 mg/dL)",
  },
  TRIGLYCERIDES: {
    below: 20,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 88,57 mg/dL)",
  },
  UREA: {
    below: 6,
    messagePt: "Valor muito baixo para mg/dL: o laudo está em mmol/L? (1 mmol/L = 6,0 mg/dL)",
  },
  CREATININE: {
    above: 15,
    messagePt: "Valor muito alto para mg/dL: o laudo está em µmol/L? (88,4 µmol/L = 1 mg/dL)",
  },
  BILIRUBIN_TOTAL: {
    above: 30,
    messagePt: "Valor muito alto para mg/dL: o laudo está em µmol/L? (17,1 µmol/L = 1 mg/dL)",
  },
  BILIRUBIN_DIRECT: {
    above: 20,
    messagePt: "Valor muito alto para mg/dL: o laudo está em µmol/L? (17,1 µmol/L = 1 mg/dL)",
  },
  VITAMIN_D_25OH: {
    above: 150,
    messagePt: "Valor muito alto para ng/mL: o laudo está em nmol/L? (2,5 nmol/L = 1 ng/mL)",
  },
  FREE_T4: {
    above: 5,
    messagePt: "Valor muito alto para ng/dL: o laudo está em pmol/L? (12,87 pmol/L = 1 ng/dL)",
  },
};

/**
 * Units a report may print the analyte in, where no value window can tell them apart: a CRP of
 * 1,2 is plausible in mg/L and in mg/dL. Shown beside the field at all times.
 */
const HINTS: Readonly<Record<string, string>> = {
  CRP: "Laudo em mg/dL? Multiplique por 10 (1 mg/dL = 10 mg/L).",
};

/** The warning for a value unusual in the analyte's unit, `null` when it reads as expected. */
export function labUnitWarning(code: string, value: number): string | null {
  const check = CHECKS[code];
  if (check === undefined) {
    return null;
  }
  const unusual =
    (check.below !== undefined && value < check.below) ||
    (check.above !== undefined && value > check.above);
  return unusual ? check.messagePt : null;
}

/** The standing unit reminder of an analyte, `null` without one. */
export function labUnitHint(code: string): string | null {
  return HINTS[code] ?? null;
}
