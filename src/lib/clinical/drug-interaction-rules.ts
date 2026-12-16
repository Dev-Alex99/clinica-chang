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

/**
 * NSAIDs and aspirin, shared with the allergy classes. Audit 2026-12-16: cetorolaco, etoricoxibe,
 * indometacina, tenoxicam and ácido mefenâmico (NSAIDs sold in Brazil, bulas ANVISA) were missing.
 */
export const NSAID_TERMS: readonly string[] = [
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
  "tenoxicam",
  "celecoxibe",
  "etoricoxibe",
  "cetorolaco",
  "indometacina",
  "acido mefenamico",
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

/**
 * Strong CYP3A4 inhibitors named by the simvastatin and domperidone bulas. Ketoconazole is left
 * out on purpose: the catalog's ketoconazole is a cream, and the name alone cannot tell the
 * cream from the (restricted) oral tablet, so it would raise a CRITICAL alert for nothing.
 */
const STRONG_CYP3A4_INHIBITOR_TERMS: readonly string[] = [
  "claritromicina",
  "eritromicina",
  "itraconazol",
  "posaconazol",
  "voriconazol",
];

/**
 * Contraindicated with simvastatin by its Brazilian bula (ANVISA Bulário Eletrônico,
 * "Contraindicações"): strong CYP3A4 inhibitors, gemfibrozil, ciclosporin and danazol.
 */
const SIMVASTATIN_CONTRAINDICATED_TERMS: readonly string[] = [
  ...STRONG_CYP3A4_INHIBITOR_TERMS,
  "genfibrozila",
  "ciclosporina",
  "danazol",
];

/**
 * CredibleMeds QTdrugs list, "Known Risk of TdP" (https://crediblemeds.org): drugs that prolong the
 * QT interval and are clearly associated with torsades de pointes. Any two of them together warn.
 */
const KNOWN_QT_RISK_TERMS: readonly string[] = [
  "azitromicina",
  "claritromicina",
  "eritromicina",
  "ciprofloxacino",
  "levofloxacino",
  "moxifloxacino",
  "amiodarona",
  "sotalol",
  "ondansetrona",
  "domperidona",
  "haloperidol",
  "clorpromazina",
  "citalopram",
  "escitalopram",
  "metadona",
];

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
    // Audit 2026-12-16 (I8): the SNRI labels carry the same bleeding warning as the SSRIs.
    id: "ssri-nsaid",
    severity: "WARNING",
    groupATerms: [...SSRI_TERMS, ...SNRI_TERMS],
    groupBTerms: NSAID_TERMS,
    titlePt: "Interação medicamentosa: Risco de sangramento gastrointestinal",
    messagePt:
      "Uso concomitante de ISRS ou IRSN e AINE aumenta o risco de sangramento gastrointestinal. Avaliar gastroproteção ou alternativa analgésica.",
  },
  {
    // Audit 2026-12-16 (I8): SSRI/SNRI labels, "Increased Risk of Bleeding", name anticoagulants.
    id: "ssri-snri-anticoagulant",
    severity: "WARNING",
    groupATerms: [...SSRI_TERMS, ...SNRI_TERMS],
    groupBTerms: [...ORAL_ANTICOAGULANT_TERMS, ...PARENTERAL_ANTICOAGULANT_TERMS],
    titlePt: "Interação medicamentosa: Risco aumentado de sangramento",
    messagePt:
      "ISRS e IRSN reduzem a agregação plaquetária; associados a anticoagulante aumentam o risco de sangramento. Monitorar sinais de sangramento (e o INR, se varfarina).",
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
    // Audit 2026-12-16 (I9): any two drugs of known TdP risk, not only an antibiotic with two of them.
    id: "qt-prolongation",
    severity: "WARNING",
    groupATerms: KNOWN_QT_RISK_TERMS,
    groupBTerms: KNOWN_QT_RISK_TERMS,
    titlePt: "Interação medicamentosa: Prolongamento do intervalo QT",
    messagePt:
      "Associação com risco aumentado de prolongamento do intervalo QT e arritmias ventriculares (Torsades de Pointes).",
  },
  {
    // Audit 2026-12-16 (I10): the simvastatin bula lists these as contraindications.
    id: "simvastatin-contraindicated",
    severity: "CRITICAL",
    groupATerms: ["sinvastatina"],
    groupBTerms: SIMVASTATIN_CONTRAINDICATED_TERMS,
    titlePt: "Interação crítica: Associação contraindicada com sinvastatina",
    messagePt:
      "A bula da sinvastatina contraindica o uso com inibidores potentes da CYP3A4 (claritromicina, eritromicina, azólicos), genfibrozila, ciclosporina ou danazol: alto risco de miopatia e rabdomiólise. Suspender a sinvastatina durante o tratamento ou escolher alternativa.",
  },
  {
    // Audit 2026-12-16 (I9): domperidone bula and EMA referral EMA/465179/2014 contraindicate it
    // with strong CYP3A4 inhibitors that prolong the QT interval.
    id: "domperidone-contraindicated",
    severity: "CRITICAL",
    groupATerms: ["domperidona"],
    groupBTerms: STRONG_CYP3A4_INHIBITOR_TERMS,
    titlePt: "Interação crítica: Associação contraindicada com domperidona",
    messagePt:
      "A bula da domperidona contraindica o uso com inibidores potentes da CYP3A4 que prolongam o intervalo QT (claritromicina, eritromicina, azólicos sistêmicos): risco de arritmia ventricular grave. Escolher outro antiemético ou outro antimicrobiano.",
  },
  {
    id: "simvastatin-myopathy",
    severity: "WARNING",
    groupATerms: ["sinvastatina"],
    groupBTerms: ["azitromicina", "anlodipino"],
    titlePt: "Interação medicamentosa: Risco aumentado de miopatia",
    messagePt:
      "Associação eleva a concentração sérica de sinvastatina, aumentando o risco de miopatia e rabdomiólise.",
  },
];
