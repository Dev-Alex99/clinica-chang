/**
 * The calculator registry (spec 04, D5): every published formula a form or ultrasound exam
 * definition may cite by `CalculatorId`. Each entry names its pure function's source; the
 * functions themselves live in their family module (`obstetric-calculators.ts`, …).
 * Results are shown, never stored as observations of their own.
 */

const OBSTETRIC_CALCULATORS = [
  {
    id: "naegele_lmp",
    labelPt: "IG e DPP pela DUM (Naegele)",
    source: "Naegele (1830); ACOG Committee Opinion 700 (2017): DPP = DUM + 280 dias",
  },
  {
    id: "robinson_crl",
    labelPt: "IG pelo CCN (Robinson)",
    source:
      "Robinson & Fleming, Br J Obstet Gynaecol 1975;82:702–710; BMUS (Loughna et al., Ultrasound 2009)",
  },
  {
    id: "hadlock_ga_bpd",
    labelPt: "IG pelo DBP (Hadlock)",
    source: "Hadlock et al., Radiology 1984;152:497–501",
  },
  {
    id: "hadlock_ga_hc",
    labelPt: "IG pela CC (Hadlock)",
    source: "Hadlock et al., Radiology 1984;152:497–501",
  },
  {
    id: "hadlock_ga_ac",
    labelPt: "IG pela CA (Hadlock)",
    source: "Hadlock et al., Radiology 1984;152:497–501",
  },
  {
    id: "hadlock_ga_fl",
    labelPt: "IG pelo CF (Hadlock)",
    source: "Hadlock et al., Radiology 1984;152:497–501",
  },
  {
    id: "hadlock_ga_combined",
    labelPt: "IG pela biometria (DBP, CC, CA, CF; Hadlock)",
    source: "Hadlock et al., Radiology 1984;152:497–501",
  },
  {
    id: "hadlock_efw",
    labelPt: "Peso fetal estimado (Hadlock IV: DBP, CC, CA, CF)",
    source: "Hadlock et al., Am J Obstet Gynecol 1985;151:333–337",
  },
] as const;

/** Functions in `who-growth/` (`assessGrowth`, `correctedAge`). */
const WHO_GROWTH_CALCULATORS = [
  {
    id: "who_growth_for_age",
    labelPt:
      "Escore Z e percentil por idade (OMS: peso, comprimento/estatura, IMC, perímetro cefálico)",
    source:
      "WHO Child Growth Standards (2006), 0–5 anos; WHO Growth Reference 5–19 years (2007); método LMS da OMS",
  },
  {
    id: "corrected_age",
    labelPt: "Idade corrigida do prematuro (IG ao nascer < 37 semanas, até 2 anos)",
    source: "Idade cronológica − (40 semanas − IG ao nascer); AAP, Pediatrics 2004;114:1362–1364",
  },
] as const;

const CALCULATORS = [...OBSTETRIC_CALCULATORS, ...WHO_GROWTH_CALCULATORS] as const;

export type CalculatorId = (typeof CALCULATORS)[number]["id"];

export interface CalculatorInfo {
  readonly id: CalculatorId;
  /** Label shown next to the computed value (pt-BR). */
  readonly labelPt: string;
  /** Publication of the formula and its coefficients; also listed in docs/02. */
  readonly source: string;
  /** Every calculator awaits validation by the clinic's medical lead (Dra. Adalfa). */
  readonly clinicalValidation: "PENDING";
}

export const CALCULATOR_IDS: readonly CalculatorId[] = CALCULATORS.map(
  (calculator) => calculator.id,
);

const CALCULATORS_BY_ID: ReadonlyMap<CalculatorId, CalculatorInfo> = new Map(
  CALCULATORS.map((calculator) => [
    calculator.id,
    { ...calculator, clinicalValidation: "PENDING" },
  ]),
);

export function calculatorById(id: CalculatorId): CalculatorInfo {
  const calculator = CALCULATORS_BY_ID.get(id);
  if (calculator === undefined) throw new Error(`Unknown calculator ${id}`);
  return calculator;
}
