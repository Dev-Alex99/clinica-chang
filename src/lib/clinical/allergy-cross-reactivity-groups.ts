import { NSAID_TERMS } from "./drug-interaction-rules";
import type { SafetyAlertSeverity } from "./prescription-safety";

/**
 * Allergy classes of the prescription safety check: an allergy to any term of a group is a CRITICAL
 * alert for every medication of the same group, and `crossReactiveGroups` adds the alert raised for
 * a related group. Terms match on word boundaries, accent-insensitive.
 */

export type AllergyGroupId =
  | "BETA_LACTAM_PENICILLIN"
  | "BETA_LACTAM_CEPHALOSPORIN"
  | "NSAID_AINE"
  | "DIPIRONA"
  | "SULFONAMIDE"
  | "MACROLIDE"
  | "FLUOROQUINOLONE"
  | "IODINE_CONTRAST";

export interface AllergyCrossReactivityGroup {
  readonly id: AllergyGroupId;
  readonly labelPt: string;
  readonly terms: readonly string[];
  readonly crossReactiveGroups?: readonly {
    readonly targetGroupId: AllergyGroupId;
    readonly severity: SafetyAlertSeverity;
    readonly titlePt: string;
    readonly messagePt: string;
  }[];
}

/**
 * Audit 2026-12-16 (I12): most NSAID hypersensitivity is cross-reactive among COX-1 inhibitors,
 * pyrazolones (dipirona) included (Kowalski ML et al., EAACI/ENDA, Allergy 2013;68:1219-32,
 * doi:10.1111/all.12260). A warning, since selective single-drug reactions do not cross.
 */
const NSAID_PYRAZOLONE_CROSS_REACTIVITY = {
  severity: "WARNING",
  titlePt: "Reatividade cruzada: AINE × Dipirona",
  messagePt:
    "Paciente com alergia a AINE ou dipirona. A hipersensibilidade a AINEs costuma ser cruzada entre inibidores da COX-1, dipirona incluída; avaliar o tipo da reação prévia antes de prescrever.",
} as const;

export const ALLERGY_GROUPS: readonly AllergyCrossReactivityGroup[] = [
  {
    id: "BETA_LACTAM_PENICILLIN",
    labelPt: "Beta-lactâmicos (Penicilinas)",
    terms: [
      "penicilina",
      "penicilinas",
      "beta-lactamicos",
      "betalactamicos",
      "amoxicilina",
      "ampicilina",
      "benzilpenicilina",
      "piperacilina",
    ],
    crossReactiveGroups: [
      {
        targetGroupId: "BETA_LACTAM_CEPHALOSPORIN",
        severity: "WARNING",
        titlePt: "Reatividade cruzada: Penicilina × Cefalosporina",
        messagePt:
          "Paciente com alergia a penicilina/beta-lactâmico. Cefalosporinas podem apresentar reatividade cruzada; avaliar gravidade da reação prévia antes de prescrever.",
      },
    ],
  },
  {
    id: "BETA_LACTAM_CEPHALOSPORIN",
    labelPt: "Beta-lactâmicos (Cefalosporinas)",
    terms: [
      "cefalosporina",
      "cefalosporinas",
      "cefalexina",
      "cefadroxila",
      "ceftriaxona",
      "cefuroxima",
      "axetilcefuroxima",
    ],
    crossReactiveGroups: [
      {
        targetGroupId: "BETA_LACTAM_PENICILLIN",
        severity: "WARNING",
        titlePt: "Reatividade cruzada: Cefalosporina × Penicilina",
        messagePt:
          "Paciente com alergia a cefalosporina. Penicilinas podem apresentar reatividade cruzada entre beta-lactâmicos; avaliar histórico alérgico.",
      },
    ],
  },
  {
    id: "NSAID_AINE",
    labelPt: "Anti-inflamatórios Não Esteroidais (AINEs)",
    terms: [
      "aines",
      "aine",
      "anti-inflamatorio",
      "anti-inflamatorios",
      "antiinflamatorio",
      "antiinflamatorios",
      ...NSAID_TERMS,
    ],
    crossReactiveGroups: [{ targetGroupId: "DIPIRONA", ...NSAID_PYRAZOLONE_CROSS_REACTIVITY }],
  },
  {
    id: "DIPIRONA",
    labelPt: "Derivados Pirazolônicos (Dipirona)",
    terms: ["dipirona", "metamizol", "buscopan composto", "dorflex", "neosaldina"],
    crossReactiveGroups: [{ targetGroupId: "NSAID_AINE", ...NSAID_PYRAZOLONE_CROSS_REACTIVITY }],
  },
  {
    id: "SULFONAMIDE",
    labelPt: "Sulfonamidas (Sulfa)",
    terms: [
      "sulfa",
      "sulfas",
      "sulfonamida",
      "sulfonamidas",
      "sulfametoxazol",
      "trimetoprima",
      "bactrim",
      "sulfadiazina",
    ],
  },
  {
    id: "MACROLIDE",
    labelPt: "Macrolídeos",
    terms: ["macrolideo", "macrolideos", "azitromicina", "claritromicina", "eritromicina"],
  },
  {
    id: "FLUOROQUINOLONE",
    labelPt: "Fluoroquinolonas",
    terms: [
      "fluoroquinolona",
      "fluoroquinolonas",
      "quinolona",
      "quinolonas",
      "ciprofloxacino",
      "levofloxacino",
      "norfloxacino",
      "moxifloxacino",
    ],
  },
  {
    id: "IODINE_CONTRAST",
    labelPt: "Iodo e Compostos Iodados",
    terms: ["iodo", "contraste iodado", "amiodarona"],
  },
];
