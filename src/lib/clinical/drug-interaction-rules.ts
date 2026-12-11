import type { SafetyAlertSeverity } from "./prescription-safety";

/**
 * The drug-drug interaction rules of the prescription safety check: two groups of active
 * ingredients (matched on word boundaries, accent-insensitive) and the alert one of each raises.
 *
 * PENDENTE DE VALIDAÇÃO CLÍNICA (Dra. Adalfa, checklist I1–I11): every rule, its severity and its
 * classes. Ticket 21 completed the classes from these sources:
 * - Serotonergic antidepressants (ISRS, IRSN, tricíclicos) and MAOIs, with tramadol and linezolid:
 *   Boyer EW, Shannon M. The serotonin syndrome. N Engl J Med 2005;352:1112-20 (tables of drugs
 *   associated with the syndrome; MAOI with any serotonergic drug as the most severe combination).
 *   Linezolid is a reversible non-selective MAOI (same source).
 * - Anticoagulants with NSAIDs or aspirin: the bleeding warnings of the Brazilian package inserts
 *   (bulas, ANVISA Bulário Eletrônico) of enoxaparina, heparina, dalteparina, fondaparinux,
 *   dabigatrana and edoxabana. The antibiotic potentiation (amoxicilina, azitromicina) stays on the
 *   oral anticoagulants only: it acts through the gut flora and the INR, not on heparins.
 */

export interface DrugInteractionRule {
  readonly id: string;
  readonly severity: SafetyAlertSeverity;
  readonly groupATerms: readonly string[];
  readonly groupBTerms: readonly string[];
  readonly titlePt: string;
  readonly messagePt: string;
}

const NSAID_TERMS: readonly string[] = [
  "acido acetilsalicilico",
  "aas",
  "aspirina",
  "ibuprofeno",
  "diclofenaco",
  "nimesulida",
  "cetoprofeno",
  "naproxeno",
  "meloxicam",
  "piroxicam",
  "celecoxibe",
];

/** Vitamin K antagonist and direct oral anticoagulants. */
const ORAL_ANTICOAGULANT_TERMS: readonly string[] = [
  "varfarina",
  "rivaroxabana",
  "apixabana",
  "edoxabana",
  "dabigatrana",
];

/** Unfractionated and low-molecular-weight heparins and fondaparinux. */
const PARENTERAL_ANTICOAGULANT_TERMS: readonly string[] = [
  "heparina",
  "enoxaparina",
  "dalteparina",
  "nadroparina",
  "fondaparinux",
];

const ACEI_ARB_TERMS: readonly string[] = [
  "enalapril",
  "captopril",
  "ramipril",
  "losartana",
  "valsartana",
];

const SSRI_TERMS: readonly string[] = [
  "fluoxetina",
  "sertralina",
  "citalopram",
  "escitalopram",
  "paroxetina",
  "fluvoxamina",
];

const SNRI_TERMS: readonly string[] = ["venlafaxina", "desvenlafaxina", "duloxetina"];

const TRICYCLIC_TERMS: readonly string[] = [
  "amitriptilina",
  "nortriptilina",
  "imipramina",
  "clomipramina",
];

/** Serotonergic antidepressants: SSRIs, SNRIs and tricyclics (Boyer & Shannon 2005). */
const SEROTONERGIC_ANTIDEPRESSANT_TERMS: readonly string[] = [
  ...SSRI_TERMS,
  ...SNRI_TERMS,
  ...TRICYCLIC_TERMS,
];

const MAOI_TERMS: readonly string[] = [
  "tranilcipromina",
  "moclobemida",
  "selegilina",
  "rasagilina",
];

const SYSTEMIC_CORTICOSTEROID_TERMS: readonly string[] = [
  "prednisona",
  "prednisolona",
  "dexametasona",
];

const BENZODIAZEPINE_TERMS: readonly string[] = ["clonazepam", "diazepam", "alprazolam"];

const OPIOID_TERMS: readonly string[] = ["tramadol", "codeina"];

const SEROTONIN_SYNDROME_TITLE = "Interação crítica: Risco de síndrome serotoninérgica";
const BLEEDING_TITLE = "Interação crítica: Risco aumentado de sangramento";

export const DRUG_INTERACTION_RULES: readonly DrugInteractionRule[] = [
  {
    id: "anticoagulant-bleeding",
    severity: "CRITICAL",
    groupATerms: ORAL_ANTICOAGULANT_TERMS,
    groupBTerms: [...NSAID_TERMS, "amoxicilina", "azitromicina"],
    titlePt: BLEEDING_TITLE,
    messagePt:
      "Associação de anticoagulante com AINE/AAS, amoxicilina ou azitromicina eleva significativamente o risco de sangramento e potencialização anticoagulante.",
  },
  {
    id: "heparin-bleeding",
    severity: "CRITICAL",
    groupATerms: PARENTERAL_ANTICOAGULANT_TERMS,
    groupBTerms: NSAID_TERMS,
    titlePt: BLEEDING_TITLE,
    messagePt:
      "Associação de heparina ou fondaparinux com AINE/AAS eleva significativamente o risco de sangramento.",
  },
  {
    id: "metronidazole-warfarin",
    severity: "CRITICAL",
    groupATerms: ["metronidazol"],
    groupBTerms: ["varfarina"],
    titlePt: "Interação crítica: Potencialização anticoagulante",
    messagePt:
      "Metronidazol inibe o metabolismo da varfarina, elevando o INR e o risco de hemorragia grave. Monitorar INR rigorosamente ou considerar alternativa.",
  },
  {
    id: "ssri-tramadol",
    severity: "CRITICAL",
    groupATerms: SEROTONERGIC_ANTIDEPRESSANT_TERMS,
    groupBTerms: ["tramadol", "linezolida"],
    titlePt: SEROTONIN_SYNDROME_TITLE,
    messagePt:
      "Associação de antidepressivo serotoninérgico (ISRS, IRSN ou tricíclico) com tramadol ou linezolida aumenta o risco de síndrome serotoninérgica (o tramadol também reduz o limiar convulsivo).",
  },
  {
    id: "maoi-serotonergic",
    severity: "CRITICAL",
    groupATerms: MAOI_TERMS,
    groupBTerms: [...SEROTONERGIC_ANTIDEPRESSANT_TERMS, "tramadol", "linezolida"],
    titlePt: SEROTONIN_SYNDROME_TITLE,
    messagePt:
      "IMAO associado a antidepressivo serotoninérgico, tramadol ou linezolida pode causar síndrome serotoninérgica grave; a associação é em geral contraindicada.",
  },
  {
    id: "benzodiazepine-opioid",
    severity: "CRITICAL",
    groupATerms: BENZODIAZEPINE_TERMS,
    groupBTerms: OPIOID_TERMS,
    titlePt: "Interação crítica: Depressão respiratória e sedação excessiva",
    messagePt:
      "Uso concomitante de benzodiazepínico e opioide aumenta o risco de sedação excessiva, depressão respiratória e overdose.",
  },
  {
    id: "acei-arb-spironolactone",
    severity: "WARNING",
    groupATerms: ACEI_ARB_TERMS,
    groupBTerms: ["espironolactona"],
    titlePt: "Interação medicamentosa: Risco de hipercalemia",
    messagePt:
      "Associação de IECA/BRA com espironolactona aumenta o risco de hipercalemia. Recomenda-se monitorar potássio sérico e função renal.",
  },
  {
    id: "acei-arb-nsaid",
    severity: "WARNING",
    groupATerms: ACEI_ARB_TERMS,
    groupBTerms: NSAID_TERMS,
    titlePt: "Interação medicamentosa: Redução anti-hipertensiva e risco renal",
    messagePt:
      "AINEs podem reduzir o efeito anti-hipertensivo de IECA/BRA e aumentar o risco de lesão renal aguda.",
  },
  {
    id: "ssri-nsaid",
    severity: "WARNING",
    groupATerms: SSRI_TERMS,
    groupBTerms: NSAID_TERMS,
    titlePt: "Interação medicamentosa: Risco de sangramento gastrointestinal",
    messagePt:
      "Uso concomitante de ISRS e AINE aumenta o risco de sangramento gastrointestinal. Avaliar gastroproteção ou alternativa analgésica.",
  },
  {
    id: "corticosteroid-nsaid",
    severity: "WARNING",
    groupATerms: SYSTEMIC_CORTICOSTEROID_TERMS,
    groupBTerms: NSAID_TERMS,
    titlePt: "Interação medicamentosa: Risco de úlcera/sangramento GI",
    messagePt:
      "Associação de corticoide sistêmico com AINE aumenta o risco de úlcera péptica e sangramento gastrointestinal.",
  },
  {
    id: "qt-prolongation",
    severity: "WARNING",
    groupATerms: ["azitromicina", "ciprofloxacino", "levofloxacino"],
    groupBTerms: ["amiodarona", "ondansetrona"],
    titlePt: "Interação medicamentosa: Prolongamento do intervalo QT",
    messagePt:
      "Associação com risco aumentado de prolongamento do intervalo QT e arritmias ventriculares (Torsades de Pointes).",
  },
  {
    id: "simvastatin-myopathy",
    severity: "WARNING",
    groupATerms: ["sinvastatina"],
    groupBTerms: ["claritromicina", "azitromicina", "anlodipino"],
    titlePt: "Interação medicamentosa: Risco aumentado de miopatia",
    messagePt:
      "Associação eleva a concentração sérica de sinvastatina, aumentando o risco de miopatia e rabdomiólise.",
  },
];
