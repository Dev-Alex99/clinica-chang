import { normalizeSearchText } from "../catalogs/br-clinical-catalogs";

export type SafetyAlertSeverity = "CRITICAL" | "WARNING";

export type SafetyAlertKind =
  | "ALLERGY_DIRECT"
  | "ALLERGY_CROSS_REACTIVITY"
  | "DRUG_INTERACTION"
  | "DUPLICATE_THERAPY";

export interface PrescriptionSafetyAlert {
  readonly id: string;
  readonly kind: SafetyAlertKind;
  readonly severity: SafetyAlertSeverity;
  readonly medicationName: string;
  readonly conflictingWith: string;
  readonly titlePt: string;
  readonly messagePt: string;
}

export interface ActiveAllergyInput {
  readonly substance: string;
  readonly severity?: string | null | undefined;
}

export interface EvaluatePrescriptionSafetyInput {
  readonly prescribedMedications: readonly string[];
  readonly activeAllergies: readonly ActiveAllergyInput[];
  readonly activeMedications: readonly string[];
}

type AllergyGroupId =
  | "BETA_LACTAM_PENICILLIN"
  | "BETA_LACTAM_CEPHALOSPORIN"
  | "NSAID_AINE"
  | "DIPIRONA"
  | "SULFONAMIDE"
  | "MACROLIDE"
  | "FLUOROQUINOLONE"
  | "IODINE_CONTRAST";

interface AllergyCrossReactivityGroup {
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

const ALLERGY_GROUPS: readonly AllergyCrossReactivityGroup[] = [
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
    ],
  },
  {
    id: "DIPIRONA",
    labelPt: "Derivados Pirazolônicos (Dipirona)",
    terms: [
      "dipirona",
      "metamizol",
      "buscopan composto",
      "dorflex",
      "neosaldina",
    ],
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
    terms: [
      "macrolideo",
      "macrolideos",
      "azitromicina",
      "claritromicina",
      "eritromicina",
    ],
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

const ANTICOAGULANT_TERMS: readonly string[] = [
  "varfarina",
  "rivaroxabana",
  "apixabana",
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
  "escitalopram",
  "paroxetina",
];

const SYSTEMIC_CORTICOSTEROID_TERMS: readonly string[] = [
  "prednisona",
  "prednisolona",
  "dexametasona",
];

const BENZODIAZEPINE_TERMS: readonly string[] = [
  "clonazepam",
  "diazepam",
  "alprazolam",
];

const OPIOID_TERMS: readonly string[] = ["tramadol", "codeina"];

interface DrugInteractionRule {
  readonly id: string;
  readonly severity: SafetyAlertSeverity;
  readonly groupATerms: readonly string[];
  readonly groupBTerms: readonly string[];
  readonly titlePt: string;
  readonly messagePt: string;
}

const DRUG_INTERACTION_RULES: readonly DrugInteractionRule[] = [
  {
    id: "anticoagulant-bleeding",
    severity: "CRITICAL",
    groupATerms: ANTICOAGULANT_TERMS,
    groupBTerms: [...NSAID_TERMS, "amoxicilina", "azitromicina"],
    titlePt: "Interação crítica: Risco aumentado de sangramento",
    messagePt:
      "Associação de anticoagulante com AINE/AAS, amoxicilina ou azitromicina eleva significativamente o risco de sangramento e potencialização anticoagulante.",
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
    groupATerms: SSRI_TERMS,
    groupBTerms: ["tramadol", "linezolida"], // linezolida (IMAO reversível): pending clinical validation
    titlePt: "Interação crítica: Risco de síndrome serotoninérgica",
    messagePt:
      "Associação de ISRS com tramadol ou linezolida aumenta o risco de síndrome serotoninérgica (o tramadol também reduz o limiar convulsivo).",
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

const NOISE_TOKENS = new Set<string>([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "com",
  "em",
  "para",
  "uso",
  "via",
  "oral",
  "topico",
  "topica",
  "nasal",
  "oftalmico",
  "injetavel",
  "intramuscular",
  "intravenoso",
  "subcutaneo",
  "comprimido",
  "comprimidos",
  "revestido",
  "revestidos",
  "mastigavel",
  "capsula",
  "capsulas",
  "gotas",
  "xarope",
  "suspensao",
  "solucao",
  "pomada",
  "creme",
  "gel",
  "spray",
  "colirio",
  "envelope",
  "frasco",
  "ampola",
  "pediatrico",
  "pediatrica",
  "pediatricas",
  "pediatricos",
  "adulto",
  "sodica",
  "sodico",
  "potassica",
  "potassico",
  "potassio",
  "sodio",
  "calcio",
  "cloridrato",
  "dicloridrato",
  "maleato",
  "fosfato",
  "sulfato",
  "succinato",
  "besilato",
  "tartarato",
  "mesilato",
  "trometamol",
  "dietilamonio",
  "benzatina",
  "monoidratada",
  "diidratado",
  "dermatologica",
  "mg",
  "g",
  "ml",
  "mcg",
  "ui",
  "l",
]);

const SEVERITY_RANK: Readonly<Record<SafetyAlertSeverity, number>> = {
  CRITICAL: 0,
  WARNING: 1,
};

const KIND_RANK: Readonly<Record<SafetyAlertKind, number>> = {
  ALLERGY_DIRECT: 0,
  ALLERGY_CROSS_REACTIVITY: 1,
  DRUG_INTERACTION: 2,
  DUPLICATE_THERAPY: 3,
};

function toWordBoundarySearchable(value: string): string {
  return normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function matchesTerm(searchableText: string, rawTerm: string): boolean {
  const normalizedTerm = toWordBoundarySearchable(rawTerm);
  if (normalizedTerm.length === 0 || searchableText.length === 0) {
    return false;
  }
  return ` ${searchableText} `.includes(` ${normalizedTerm} `);
}

function matchesAnyTerm(
  searchableText: string,
  terms: readonly string[],
): boolean {
  for (const term of terms) {
    if (matchesTerm(searchableText, term)) {
      return true;
    }
  }
  return false;
}

function extractCoreTokens(value: string): string[] {
  const withoutParentheticals = normalizeSearchText(value).replace(
    /\([^)]*\)/g,
    " ",
  );
  const cleaned = withoutParentheticals
    .replace(/\b\d+(?:[.,]\d+)*\s*(?:mg|g|ml|mcg|ui|%)(?:\/\d*\s*(?:mg|g|ml))?\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  if (cleaned.length === 0) {
    return [];
  }

  const tokens = cleaned.split(" ").filter((token) => {
    if (token.length < 3) {
      return false;
    }
    if (/^\d+$/.test(token)) {
      return false;
    }
    return !NOISE_TOKENS.has(token);
  });

  return Array.from(new Set(tokens)).sort();
}

function getCanonicalMedicationKey(value: string): string {
  const tokens = extractCoreTokens(value);
  if (tokens.length > 0) {
    return tokens.join("+");
  }
  return toWordBoundarySearchable(value);
}

function findMatchingAllergyGroups(
  searchableText: string,
): readonly AllergyCrossReactivityGroup[] {
  const matched: AllergyCrossReactivityGroup[] = [];
  for (const group of ALLERGY_GROUPS) {
    if (matchesAnyTerm(searchableText, group.terms)) {
      matched.push(group);
    }
  }
  return matched;
}

function isDirectAllergyMatch(
  medicationSearchable: string,
  medicationTokens: readonly string[],
  allergySearchable: string,
  allergyTokens: readonly string[],
): boolean {
  if (
    allergySearchable.length >= 3 &&
    matchesTerm(medicationSearchable, allergySearchable)
  ) {
    return true;
  }

  if (
    medicationSearchable.length >= 3 &&
    matchesTerm(allergySearchable, medicationSearchable)
  ) {
    return true;
  }

  if (allergyTokens.length === 0 || medicationTokens.length === 0) {
    return false;
  }

  const medicationTokenSet = new Set(medicationTokens);
  for (const token of allergyTokens) {
    if (token.length >= 4 && medicationTokenSet.has(token)) {
      return true;
    }
  }

  return false;
}

function buildAlertId(parts: readonly string[]): string {
  return parts.map((part) => toWordBoundarySearchable(part)).join("::");
}

function evaluateAllergiesForMedication(
  medicationName: string,
  medicationSearchable: string,
  medicationTokens: readonly string[],
  medicationGroups: readonly AllergyCrossReactivityGroup[],
  activeAllergies: readonly ActiveAllergyInput[],
  alertsById: Map<string, PrescriptionSafetyAlert>,
): void {
  const medicationGroupIds = new Set<AllergyGroupId>(
    medicationGroups.map((group) => group.id),
  );

  for (const allergy of activeAllergies) {
    const allergySubstance = allergy.substance.trim();
    if (allergySubstance.length === 0) {
      continue;
    }

    const allergySearchable = toWordBoundarySearchable(allergySubstance);
    if (allergySearchable.length === 0) {
      continue;
    }

    const allergyTokens = extractCoreTokens(allergySubstance);

    if (
      isDirectAllergyMatch(
        medicationSearchable,
        medicationTokens,
        allergySearchable,
        allergyTokens,
      )
    ) {
      const id = buildAlertId([
        "ALLERGY_DIRECT",
        medicationName,
        allergySubstance,
      ]);
      if (!alertsById.has(id)) {
        alertsById.set(id, {
          id,
          kind: "ALLERGY_DIRECT",
          severity: "CRITICAL",
          medicationName,
          conflictingWith: allergySubstance,
          titlePt: `Alergia direta registrada: ${allergySubstance}`,
          messagePt: `Paciente possui alergia registrada a "${allergySubstance}". A prescrição de "${medicationName}" é contraindicada.`,
        });
      }
      continue;
    }

    const allergyGroups = findMatchingAllergyGroups(allergySearchable);
    let emittedSameGroupAlert = false;

    for (const allergyGroup of allergyGroups) {
      if (medicationGroupIds.has(allergyGroup.id)) {
        const id = buildAlertId([
          "ALLERGY_CROSS_REACTIVITY",
          allergyGroup.id,
          medicationName,
          allergySubstance,
        ]);
        if (!alertsById.has(id)) {
          alertsById.set(id, {
            id,
            kind: "ALLERGY_CROSS_REACTIVITY",
            severity: "CRITICAL",
            medicationName,
            conflictingWith: allergySubstance,
            titlePt: `Reatividade cruzada (${allergyGroup.labelPt})`,
            messagePt: `Paciente com alergia a "${allergySubstance}" (${allergyGroup.labelPt}). "${medicationName}" pertence à mesma classe farmacológica e apresenta alto risco de reação alérgica.`,
          });
        }
        emittedSameGroupAlert = true;
      }
    }

    if (emittedSameGroupAlert) {
      continue;
    }

    for (const allergyGroup of allergyGroups) {
      const crossReactiveRules = allergyGroup.crossReactiveGroups;
      if (!crossReactiveRules) {
        continue;
      }

      for (const crossRule of crossReactiveRules) {
        if (medicationGroupIds.has(crossRule.targetGroupId)) {
          const id = buildAlertId([
            "ALLERGY_CROSS_REACTIVITY",
            allergyGroup.id,
            crossRule.targetGroupId,
            medicationName,
            allergySubstance,
          ]);
          if (!alertsById.has(id)) {
            alertsById.set(id, {
              id,
              kind: "ALLERGY_CROSS_REACTIVITY",
              severity: crossRule.severity,
              medicationName,
              conflictingWith: allergySubstance,
              titlePt: crossRule.titlePt,
              messagePt: crossRule.messagePt,
            });
          }
        }
      }
    }
  }
}

function evaluateInteractionPair(
  primaryMedicationName: string,
  primarySearchable: string,
  secondaryMedicationName: string,
  secondarySearchable: string,
  alertsById: Map<string, PrescriptionSafetyAlert>,
): void {
  if (
    getCanonicalMedicationKey(primaryMedicationName) ===
    getCanonicalMedicationKey(secondaryMedicationName)
  ) {
    return;
  }

  for (const rule of DRUG_INTERACTION_RULES) {
    const matchesForward =
      matchesAnyTerm(primarySearchable, rule.groupATerms) &&
      matchesAnyTerm(secondarySearchable, rule.groupBTerms);
    const matchesReverse =
      matchesAnyTerm(primarySearchable, rule.groupBTerms) &&
      matchesAnyTerm(secondarySearchable, rule.groupATerms);

    if (!matchesForward && !matchesReverse) {
      continue;
    }

    const sortedPair = [
      toWordBoundarySearchable(primaryMedicationName),
      toWordBoundarySearchable(secondaryMedicationName),
    ].sort();

    const id = buildAlertId([
      "DRUG_INTERACTION",
      rule.id,
      sortedPair[0] ?? "",
      sortedPair[1] ?? "",
    ]);

    if (!alertsById.has(id)) {
      alertsById.set(id, {
        id,
        kind: "DRUG_INTERACTION",
        severity: rule.severity,
        medicationName: primaryMedicationName,
        conflictingWith: secondaryMedicationName,
        titlePt: rule.titlePt,
        messagePt: rule.messagePt,
      });
    }
  }
}

/**
 * Evaluates a list of prescribed medications against the patient's active
 * allergies, continuous medications, and intra-prescription conflicts.
 *
 * Pure, deterministic, zero-dependency clinical safety engine.
 * Returns deduplicated alerts sorted with CRITICAL first.
 */
export function evaluatePrescriptionSafety(
  input: EvaluatePrescriptionSafetyInput,
): PrescriptionSafetyAlert[] {
  const prescribed = input.prescribedMedications
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

  if (prescribed.length === 0) {
    return [];
  }

  const activeMeds = input.activeMedications
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

  const prescribedMeta = prescribed.map((name) => {
    const searchable = toWordBoundarySearchable(name);
    return {
      name,
      searchable,
      tokens: extractCoreTokens(name),
      canonicalKey: getCanonicalMedicationKey(name),
      allergyGroups: findMatchingAllergyGroups(searchable),
    };
  });

  const activeMeta = activeMeds.map((name) => ({
    name,
    searchable: toWordBoundarySearchable(name),
    canonicalKey: getCanonicalMedicationKey(name),
  }));

  const alertsById = new Map<string, PrescriptionSafetyAlert>();

  // 1. Direct allergies and pharmacological cross-reactivity
  for (const med of prescribedMeta) {
    evaluateAllergiesForMedication(
      med.name,
      med.searchable,
      med.tokens,
      med.allergyGroups,
      input.activeAllergies,
      alertsById,
    );
  }

  // 2. Intra-prescription duplicate therapy & drug-drug interactions
  for (let i = 0; i < prescribedMeta.length; i += 1) {
    const medA = prescribedMeta[i];
    if (!medA) {
      continue;
    }

    for (let j = i + 1; j < prescribedMeta.length; j += 1) {
      const medB = prescribedMeta[j];
      if (!medB) {
        continue;
      }

      if (
        medA.canonicalKey.length > 0 &&
        medA.canonicalKey === medB.canonicalKey
      ) {
        const id = buildAlertId([
          "DUPLICATE_THERAPY",
          "PRESCRIPTION",
          medA.canonicalKey,
        ]);
        if (!alertsById.has(id)) {
          alertsById.set(id, {
            id,
            kind: "DUPLICATE_THERAPY",
            severity: "WARNING",
            medicationName: medB.name,
            conflictingWith: medA.name,
            titlePt: "Duplicidade terapêutica na prescrição",
            messagePt: `"${medB.name}" possui o mesmo princípio ativo de "${medA.name}", já incluído nesta prescrição.`,
          });
        }
        continue;
      }

      evaluateInteractionPair(
        medA.name,
        medA.searchable,
        medB.name,
        medB.searchable,
        alertsById,
      );
    }
  }

  // 3. Prescribed vs patient's active continuous medications
  for (const prescribedMed of prescribedMeta) {
    for (const activeMed of activeMeta) {
      if (
        prescribedMed.canonicalKey.length > 0 &&
        prescribedMed.canonicalKey === activeMed.canonicalKey
      ) {
        const id = buildAlertId([
          "DUPLICATE_THERAPY",
          "ACTIVE_MEDICATION",
          prescribedMed.canonicalKey,
        ]);
        if (!alertsById.has(id)) {
          alertsById.set(id, {
            id,
            kind: "DUPLICATE_THERAPY",
            severity: "WARNING",
            medicationName: prescribedMed.name,
            conflictingWith: activeMed.name,
            titlePt: "Duplicidade com medicamento de uso contínuo",
            messagePt: `Paciente já faz uso contínuo de "${activeMed.name}". Verifique se a prescrição de "${prescribedMed.name}" é intencional.`,
          });
        }
        continue;
      }

      evaluateInteractionPair(
        prescribedMed.name,
        prescribedMed.searchable,
        activeMed.name,
        activeMed.searchable,
        alertsById,
      );
    }
  }

  return Array.from(alertsById.values()).sort((a, b) => {
    const severityDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (severityDiff !== 0) {
      return severityDiff;
    }
    const kindDiff = KIND_RANK[a.kind] - KIND_RANK[b.kind];
    if (kindDiff !== 0) {
      return kindDiff;
    }
    const medDiff = a.medicationName.localeCompare(b.medicationName, "pt-BR");
    if (medDiff !== 0) {
      return medDiff;
    }
    return a.conflictingWith.localeCompare(b.conflictingWith, "pt-BR");
  });
}
