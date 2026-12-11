import type { PersistedAnaphylaxisPlan } from "./anaphylaxis-action-plan";

/**
 * The printed body of the Plano de Ação de Anafilaxia (spec 04, D7; ticket 13), for the family
 * or the school. The patient's allergens and the rescue medication come from the issued payload;
 * the signs and the steps are fixed text.
 *
 * Pendente de validação clínica (Dra. Adalfa): every fixed line below. Conservative wording
 * adapted from the World Allergy Organization anaphylaxis guidance 2020 (Cardona V et al., World
 * Allergy Organ J 2020;13(10):100472) and the EAACI anaphylaxis guidelines, 2021 update (Muraro A
 * et al., Allergy 2022;77(2):357-377): adrenaline (epinephrine) IM in the anterolateral thigh is
 * the first-line treatment, a second dose after 5-15 minutes without improvement, the patient
 * lying with legs raised (sitting if breathing is hard, on the side if vomiting or unconscious),
 * never standing up suddenly, antihistamines never replacing adrenaline, and transfer to an
 * emergency service even after improvement. The emergency number is SAMU 192.
 */

export const ANAPHYLAXIS_PLAN_MILD_SIGNS: readonly string[] = [
  "- Coceira na boca, nos olhos ou na pele.",
  "- Poucas placas vermelhas na pele (urticária) ou vermelhidão em uma área.",
  "- Coceira no nariz, espirros ou coriza.",
  "- Enjoo leve ou desconforto leve na barriga.",
];

export const ANAPHYLAXIS_PLAN_MILD_ACTION: readonly string[] = [
  "Fique junto da pessoa e observe-a de perto; não a deixe sozinha.",
  "Avise os responsáveis. Se aparecer qualquer sinal grave, ou sinais em mais de uma parte do corpo ao mesmo tempo, trate como anafilaxia (abaixo).",
];

export const ANAPHYLAXIS_PLAN_SEVERE_SIGNS: readonly string[] = [
  "- Falta de ar, chiado no peito ou tosse repetida.",
  "- Aperto ou rouquidão na garganta, dificuldade para engolir ou para falar.",
  "- Inchaço da língua ou dos lábios.",
  "- Palidez ou lábios arroxeados, tontura, desmaio ou pulso fraco.",
  "- Vômitos repetidos ou dor forte na barriga.",
  "- Placas vermelhas espalhadas pelo corpo.",
  "- Sensação de que algo ruim vai acontecer, confusão ou sonolência.",
];

export const ANAPHYLAXIS_PLAN_SEVERE_ACTION: readonly string[] = [
  "1. Aplique a adrenalina IMEDIATAMENTE, conforme a medicação de resgate abaixo, na parte externa da coxa (pode ser por cima da roupa). Não espere os sintomas piorarem.",
  "2. Ligue para o SAMU 192 e diga que é uma anafilaxia (reação alérgica grave).",
  "3. Deite a pessoa com as pernas elevadas. Se tiver dificuldade para respirar, deixe-a sentada; se vomitar ou estiver desacordada, deite-a de lado. Não a coloque de pé nem a deixe andar.",
  "4. Se não houver melhora em 5 a 15 minutos, aplique a segunda dose, se disponível e prescrita.",
  "5. Avise os responsáveis. Mesmo que melhore, a pessoa deve ser levada a um serviço de emergência.",
  "Antialérgico (anti-histamínico) não substitui a adrenalina.",
];

/** The auto-injector is prescribed on a prescription of its own; the plan only mentions it. */
const RESCUE_PRESCRIPTION_NOTE =
  "A adrenalina autoinjetável, quando indicada, é prescrita em receita médica própria.";

interface PlanSection {
  readonly heading: string;
  readonly lines: readonly string[];
}

/** The plan's body sections, in print order; `notes` is the doctor's optional free text. */
export function buildAnaphylaxisPlanSections(
  plan: PersistedAnaphylaxisPlan,
  notes: string,
): PlanSection[] {
  const allergens = plan.allergens.map((allergen) =>
    allergen.reaction === undefined
      ? `- ${allergen.substance}`
      : `- ${allergen.substance} (reação: ${allergen.reaction})`,
  );
  const sections: PlanSection[] = [
    { heading: "Alérgenos a evitar (alergias confirmadas)", lines: allergens },
    { heading: "Sinais leves", lines: ANAPHYLAXIS_PLAN_MILD_SIGNS },
    { heading: "O que fazer em caso de sinais leves", lines: ANAPHYLAXIS_PLAN_MILD_ACTION },
    { heading: "Sinais graves (anafilaxia)", lines: ANAPHYLAXIS_PLAN_SEVERE_SIGNS },
    { heading: "O que fazer em caso de sinais graves", lines: ANAPHYLAXIS_PLAN_SEVERE_ACTION },
    {
      heading: "Medicação de resgate (prescrita pelo médico)",
      lines: [plan.rescueMedication, RESCUE_PRESCRIPTION_NOTE],
    },
  ];
  const trimmedNotes = notes.trim();
  if (trimmedNotes.length > 0) {
    sections.push({ heading: "Orientações adicionais", lines: [trimmedNotes] });
  }
  sections.push({ heading: "Emergência", lines: ["SAMU 192 - ligação gratuita, 24 horas."] });
  return sections;
}
