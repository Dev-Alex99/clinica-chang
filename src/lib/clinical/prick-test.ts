import { z } from "zod";
import type { ObservationProjection } from "./consultation-observations";
import { PRICK_TEST_PANEL_KEYS } from "./prick-test-panels";

/**
 * Prick test 2.0 of the Alergologia v2 payload (spec 04, D7): panel, antihistamine suspension,
 * histamine and saline controls, and one row per allergen with wheal and erythema in mm. The
 * interpretation is calculated on read and never stored as an observation of its own; the doctor
 * may only mark a row Duvidoso (`EQUIVOCAL`) over it.
 *
 * Pendente de validação clínica (Dra. Adalfa): the 3 mm threshold over the negative control, the
 * control validity rules (histamine at least 3 mm above saline; saline under 3 mm) and the
 * antihistamine warnings.
 */

/** A wheal at least this much larger than the negative control reads positive. */
export const PRICK_POSITIVE_THRESHOLD_MM = 3;

/** The observation code each measured wheal projects to, qualified by its allergen. */
export const PRICK_WHEAL_OBSERVATION_CODE = "PRICK_WHEAL_MM";

/** Largest diameter the form accepts, equal to the catalog's plausible maximum of the code. */
export const PRICK_MAX_MM = 100;

/** Longest allergen name: it is the observation's `qualifier` (varchar 120). */
export const PRICK_ALLERGEN_MAX_LENGTH = 120;

export const ANTIHISTAMINE_SUSPENSION_ANSWERS = ["YES", "NO", "UNKNOWN"] as const;
export type AntihistamineSuspension = (typeof ANTIHISTAMINE_SUSPENSION_ANSWERS)[number];

/**
 * `NOT_INTERPRETABLE` is calculated only (never stored): a result that would read negative while
 * the histamine control did not react.
 */
export type PrickInterpretation = "POSITIVE" | "NEGATIVE" | "EQUIVOCAL" | "NOT_INTERPRETABLE";

function millimetres(label: string) {
  return z
    .number({ invalid_type_error: `${label} deve ser um número.` })
    .min(0, `${label} não pode ser negativo.`)
    .max(PRICK_MAX_MM, `${label} deve ser no máximo ${PRICK_MAX_MM} mm.`);
}

export const prickTestResultV2Schema = z
  .object({
    allergen: z
      .string()
      .trim()
      .min(1, "Alérgeno é obrigatório.")
      .max(
        PRICK_ALLERGEN_MAX_LENGTH,
        `Alérgeno deve ter no máximo ${PRICK_ALLERGEN_MAX_LENGTH} caracteres.`,
      ),
    /** `null` while the allergen has not been read: the row is not projected. */
    whealMm: millimetres("Pápula").nullable(),
    erythemaMm: millimetres("Eritema").nullable(),
    /** `null` keeps the calculated interpretation; `EQUIVOCAL` is the doctor's Duvidoso. */
    interpretation: z.enum(["EQUIVOCAL"]).nullable(),
  })
  .strict("Campo não permitido no resultado do prick test.");

export const prickTestSchema = z
  .object({
    panelKey: z.enum(PRICK_TEST_PANEL_KEYS, {
      errorMap: () => ({ message: "Painel de prick test inválido." }),
    }),
    antihistamineSuspended: z.enum(ANTIHISTAMINE_SUSPENSION_ANSWERS, {
      errorMap: () => ({ message: "Informe se o paciente suspendeu os anti-histamínicos." }),
    }),
    /** Histamine. */
    positiveControlMm: millimetres("Controle positivo").nullable(),
    /** Saline solution. */
    negativeControlMm: millimetres("Controle negativo").nullable(),
    results: z
      .array(prickTestResultV2Schema)
      .max(100)
      .refine(
        (results) =>
          new Set(results.map((result) => result.allergen.toLocaleLowerCase("pt-BR"))).size ===
          results.length,
        { message: "Alérgeno repetido no prick test." },
      ),
  })
  .strict("Campo não permitido no prick test.");

export type PrickTestResultV2 = z.infer<typeof prickTestResultV2Schema>;
export type PrickTest = z.infer<typeof prickTestSchema>;

/**
 * Positive when the wheal exceeds the negative control by at least 3 mm; `null` until both are
 * measured.
 */
export function calculatePrickInterpretation(
  whealMm: number | null,
  negativeControlMm: number | null,
): "POSITIVE" | "NEGATIVE" | null {
  if (whealMm === null || negativeControlMm === null) {
    return null;
  }
  return reachesPrickThreshold(whealMm, negativeControlMm) ? "POSITIVE" : "NEGATIVE";
}

/**
 * Whether `wheal` exceeds `control` by at least the 3 mm threshold. Compared in tenths of a
 * millimetre, the precision of the form: in IEEE-754, 4.1 − 1.1 is 2.9999999999999996.
 */
function reachesPrickThreshold(whealMm: number, controlMm: number): boolean {
  return Math.round((whealMm - controlMm) * 10) >= PRICK_POSITIVE_THRESHOLD_MM * 10;
}

/** The two controls of a prick test. */
export type PrickControls = Pick<PrickTest, "positiveControlMm" | "negativeControlMm">;

/**
 * Whether the histamine control failed to react (less than 3 mm above saline): antihistamines or
 * poor skin reactivity, so a negative result cannot be read. `false` until both are measured.
 */
function positiveControlNonReactive({
  positiveControlMm,
  negativeControlMm,
}: PrickControls): boolean {
  return (
    positiveControlMm !== null &&
    negativeControlMm !== null &&
    !reachesPrickThreshold(positiveControlMm, negativeControlMm)
  );
}

/** Whether saline itself raised a 3 mm wheal (dermographism), so positives may be false. */
function negativeControlReactive({ negativeControlMm }: PrickControls): boolean {
  return negativeControlMm !== null && reachesPrickThreshold(negativeControlMm, 0);
}

/**
 * The interpretation shown for a row: the doctor's Duvidoso, else the calculated one, which is
 * `NOT_INTERPRETABLE` instead of negative while the histamine control did not react.
 */
export function prickResultInterpretation(
  result: PrickTestResultV2,
  controls: PrickControls,
): PrickInterpretation | null {
  if (result.interpretation !== null) {
    return result.interpretation;
  }
  const calculated = calculatePrickInterpretation(result.whealMm, controls.negativeControlMm);
  return calculated === "NEGATIVE" && positiveControlNonReactive(controls)
    ? "NOT_INTERPRETABLE"
    : calculated;
}

/** Rows whose wheal was measured: the results of the test. */
export function measuredPrickResults(prickTest: PrickTest | null): PrickTestResultV2[] {
  return prickTest === null ? [] : prickTest.results.filter((result) => result.whealMm !== null);
}

/** One `PRICK_WHEAL_MM` observation per measured wheal, qualified by its allergen. */
export function prickTestObservations(prickTest: PrickTest | null): ObservationProjection[] {
  return measuredPrickResults(prickTest).flatMap((result) =>
    result.whealMm === null
      ? []
      : [{ code: PRICK_WHEAL_OBSERVATION_CODE, value: result.whealMm, qualifier: result.allergen }],
  );
}

/** Why the prick test cannot be signed (pt-BR), or `null`: a test with results needs both controls. */
export function prickTestSignIssue(prickTest: PrickTest | null): string | null {
  if (prickTest === null || measuredPrickResults(prickTest).length === 0) {
    return null;
  }
  if (prickTest.positiveControlMm === null || prickTest.negativeControlMm === null) {
    return "Informe o controle positivo (histamina) e o controle negativo (solução salina) do prick test antes de assinar.";
  }
  return null;
}

/** The warnings on the validity of the controls (pt-BR), for the form and the signed text. */
export function prickControlWarningsPt(controls: PrickControls): string[] {
  return [
    ...(positiveControlNonReactive(controls)
      ? ["Controle positivo não reativo: resultados negativos não interpretáveis."]
      : []),
    ...(negativeControlReactive(controls)
      ? [
          "Controle negativo ≥ 3 mm (possível dermografismo): resultados positivos podem ser falsos positivos.",
        ]
      : []),
  ];
}

const ANTIHISTAMINE_WARNINGS_PT: Readonly<Record<AntihistamineSuspension, string | null>> = {
  YES: null,
  NO: "Paciente não suspendeu os anti-histamínicos: o prick test pode dar falso negativo.",
  UNKNOWN: "Suspensão dos anti-histamínicos não confirmada: o prick test pode dar falso negativo.",
};

/**
 * Every warning on the test (pt-BR; none blocks the signature): antihistamines not suspended or
 * not confirmed, and the validity of the controls. Sources: Heinzerling et al., Clin Transl
 * Allergy 2013;3:3; Bernstein et al., Ann Allergy Asthma Immunol 2008;100(3 Suppl 3):S1-148.
 * Pendente de validação clínica (Dra. Adalfa).
 */
export function prickTestWarningsPt(prickTest: PrickTest | null): string[] {
  if (prickTest === null) {
    return [];
  }
  const antihistamine = ANTIHISTAMINE_WARNINGS_PT[prickTest.antihistamineSuspended];
  return [...(antihistamine === null ? [] : [antihistamine]), ...prickControlWarningsPt(prickTest)];
}
