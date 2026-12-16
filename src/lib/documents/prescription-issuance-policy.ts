import { z } from "zod";
import {
  CONTROLLED_FORM_LABELS_PT,
  isPrintableControlledForm,
} from "@/lib/catalogs/controlled-substances";
import type {
  ControlledClassification,
  ControlledList,
  ControlledPrescriptionForm,
} from "@/lib/catalogs/controlled-substances";
import { findControlledSubstances } from "@/lib/catalogs/medication-classification";
import { normalizeSearchText } from "@/lib/catalogs/normalize-search-text";
import type {
  PrescriptionSafetyAlert,
  SafetyAlertKind,
  SafetyAlertSeverity,
} from "@/lib/clinical/prescription-safety";
import { evaluatePrescriptionSafetyWithReports } from "@/lib/clinical/reported-allergy-safety";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";
import {
  controlledSubstancesInFreeText,
  freeTextNamesAntimicrobial,
  printedFreeTextOf,
  withoutFreeTextDuplicates,
} from "./prescription-free-text";
import type { PrescriptionItemPrintedText } from "./prescription-free-text";
import {
  c1SubstancesOf,
  classifyPrescriptionItem,
  isBlockedClassification,
  MAX_C1_SUBSTANCES_PER_PRESCRIPTION,
} from "./prescription-grouping";
import type { ClassifiedGroupableItem } from "./prescription-grouping";

/**
 * Prescription issuance policy: the single seam every prescription passes through before
 * it is persisted. Pure and database-free (the server loads the patient's facts and maps
 * the decision to HTTP), so it can be exercised as a table of cases.
 */

const SAFETY_ALERT_KINDS = [
  "ALLERGY_DIRECT",
  "ALLERGY_CROSS_REACTIVITY",
  "DRUG_INTERACTION",
  "DUPLICATE_THERAPY",
] as const satisfies readonly SafetyAlertKind[];

const SAFETY_ALERT_SEVERITIES = [
  "CRITICAL",
  "WARNING",
] as const satisfies readonly SafetyAlertSeverity[];

const alertIdSchema = z.string().trim().min(1).max(2000);

/** The doctor's acknowledgement of the CRITICAL alerts the server reported. */
export const prescriptionSafetyOverrideSchema = z.object({
  acknowledgedAlertIds: z.array(alertIdSchema).min(1).max(200),
  justification: z
    .string()
    .trim()
    .min(10, "A justificativa clínica deve ter pelo menos 10 caracteres.")
    .max(500, "A justificativa clínica deve ter no máximo 500 caracteres."),
});

export type PrescriptionSafetyOverride = z.infer<typeof prescriptionSafetyOverrideSchema>;

/** Stored in the prescription payload; never printed. */
export const prescriptionSafetyReviewSchema = z.object({
  alerts: z
    .array(
      z.object({
        id: alertIdSchema,
        kind: z.enum(SAFETY_ALERT_KINDS),
        severity: z.enum(SAFETY_ALERT_SEVERITIES),
      }),
    )
    .max(500),
  override: prescriptionSafetyOverrideSchema.optional(),
});

export type PrescriptionSafetyReview = z.infer<typeof prescriptionSafetyReviewSchema>;

export const PRESCRIPTION_SAFETY_ACK_REQUIRED_MESSAGE =
  "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.";

/** 422: unacknowledged CRITICAL alerts; carries the alerts as evaluated now. */
export class PrescriptionSafetyAckRequiredError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "PRESCRIPTION_SAFETY_ACK_REQUIRED" as const;
  public readonly userMessagePtBr = PRESCRIPTION_SAFETY_ACK_REQUIRED_MESSAGE;
  public readonly alerts: readonly PrescriptionSafetyAlert[];

  constructor(alerts: readonly PrescriptionSafetyAlert[]) {
    super("Prescription has unacknowledged CRITICAL safety alerts");
    this.name = "PrescriptionSafetyAckRequiredError";
    this.alerts = alerts;
  }
}

export const PRESCRIPTION_CATEGORIES = ["SIMPLE", "ANTIMICROBIAL", "CONTROLLED_SPECIAL"] as const;
export type PrescriptionCategory = (typeof PRESCRIPTION_CATEGORIES)[number];

/** Every printed field: the details are free text the policy evaluates like the name. */
export interface PrescriptionIssuanceItem extends PrescriptionItemPrintedText {
  /** Exactly as it will be printed. */
  readonly medication: string;
  readonly catalogId?: string | undefined;
  readonly quantity?: string | undefined;
  readonly duration?: string | undefined;
}

export interface PrescriptionIssuanceRequest {
  readonly items: readonly PrescriptionIssuanceItem[];
  /** Free-text prescription body, printed as is: evaluated like the items, line by line. */
  readonly body?: string | undefined;
  readonly requestedCategory?: PrescriptionCategory | undefined;
  readonly safetyOverride?: PrescriptionSafetyOverride | undefined;
}

/** The patient's clinical facts as loaded by the server at issuance time. */
export interface PatientSafetyFacts {
  /** Recorded active allergies plus pending patient reports (`patientReported`, unknown severity). */
  readonly activeAllergies: readonly SafetyAllergyInput[];
  readonly activeMedications: readonly string[];
}

export interface PatientAddressFacts {
  readonly street?: string | null | undefined;
  readonly number?: string | null | undefined;
  readonly neighborhood?: string | null | undefined;
  readonly city?: string | null | undefined;
  readonly uf?: string | null | undefined;
}

/** Everything the policy reads besides the request, loaded by the server at issuance time. */
export interface PrescriptionIssuanceFacts extends PatientSafetyFacts {
  readonly patientAddress: PatientAddressFacts;
  readonly clinicPhone: string | null | undefined;
}

export interface OverriddenAlert {
  readonly id: string;
  readonly kind: SafetyAlertKind;
  /** Position in the issued document's `safetyReview.alerts`. */
  readonly alertIndex: number;
}

/** Per-item snapshot stored with the prescription, so history never follows catalog edits. */
export interface ClassifiedPrescriptionItem {
  readonly catalogId: string | null;
  readonly controlled: ControlledClassification | null;
}

export interface BlockedControlledItem {
  /** Index in the request's items; -1 for a substance found in a free-text body. */
  readonly itemIndex: number;
  readonly medication: string;
  readonly list: ControlledList;
  readonly requiredForm: ControlledPrescriptionForm;
}

export type ControlledPrescriptionMissingField =
  "PATIENT_ADDRESS" | "CLINIC_PHONE" | "ITEM_QUANTITY" | "ITEM_DURATION" | "STRUCTURED_ITEMS";

export interface PrescriptionCategoryGroup {
  readonly category: PrescriptionCategory;
  readonly itemIndexes: readonly number[];
}

export type PrescriptionIssuanceRejection =
  | {
      readonly code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED";
      readonly message: string;
      readonly blockedItems: readonly BlockedControlledItem[];
    }
  | {
      readonly code: "PRESCRIPTION_CATEGORY_MIXED";
      readonly message: string;
      readonly groups: readonly PrescriptionCategoryGroup[];
    }
  | {
      readonly code: "PRESCRIPTION_CATEGORY_MISMATCH";
      readonly message: string;
      readonly derivedCategory: PrescriptionCategory;
    }
  | {
      readonly code: "CONTROLLED_PRESCRIPTION_INCOMPLETE";
      readonly message: string;
      readonly missing: readonly ControlledPrescriptionMissingField[];
    }
  | { readonly code: "CONTROLLED_TREATMENT_LIMIT_EXCEEDED"; readonly message: string }
  | { readonly code: "CONTROLLED_C1_SUBSTANCE_LIMIT_EXCEEDED"; readonly message: string };

/** 422: the prescription breaks a Portaria 344 / RDC 471 rule; carries the pt-BR reason. */
export class PrescriptionIssuanceRejectedError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code: PrescriptionIssuanceRejection["code"];
  public readonly userMessagePtBr: string;
  public readonly rejection: PrescriptionIssuanceRejection;

  constructor(rejection: PrescriptionIssuanceRejection) {
    super(`Prescription rejected: ${rejection.code}`);
    this.name = "PrescriptionIssuanceRejectedError";
    this.code = rejection.code;
    this.userMessagePtBr = rejection.message;
    this.rejection = rejection;
  }
}

export type PrescriptionIssuanceDecision =
  | {
      readonly outcome: "ISSUE";
      readonly category: PrescriptionCategory;
      /** Index-aligned with the request's items. */
      readonly classifiedItems: readonly ClassifiedPrescriptionItem[];
      readonly safetyReview: PrescriptionSafetyReview;
      /** The CRITICAL alerts issued over; empty when nothing was overridden. */
      readonly overriddenAlerts: readonly OverriddenAlert[];
    }
  | { readonly outcome: "REJECT"; readonly rejection: PrescriptionIssuanceRejection }
  | {
      readonly outcome: "SAFETY_ACK_REQUIRED";
      readonly alerts: readonly PrescriptionSafetyAlert[];
    };

// ---------------------------------------------------------------------------
// Portaria SVS/MS nº 344/1998 and RDC ANVISA nº 471/2021
// ---------------------------------------------------------------------------

const PORTARIA_344 = "Portaria SVS/MS nº 344/1998";

/** Pending clinical validation: exceeding 60 days of treatment blocks (it is not a warning). */
const MAX_CONTROLLED_TREATMENT_DAYS = 60;

type ClassifiedItem = ClassifiedGroupableItem;

function blockedFormSentence(item: BlockedControlledItem): string {
  const prefix = `${item.medication} pertence à lista ${item.list} da ${PORTARIA_344} e exige`;
  if (item.requiredForm === "NOT_SUPPORTED") {
    return `${prefix} ${CONTROLLED_FORM_LABELS_PT.NOT_SUPPORTED}.`;
  }
  return `${prefix} ${CONTROLLED_FORM_LABELS_PT[item.requiredForm]}, em talonário numerado fornecido pela Vigilância Sanitária.`;
}

export function formRequiredRejection(
  blockedItems: readonly BlockedControlledItem[],
): PrescriptionIssuanceRejection {
  return {
    code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
    message: [
      ...blockedItems.map(blockedFormSentence),
      "O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.",
    ].join(" "),
    blockedItems,
  };
}

const MISSING_FIELD_TEXT_PT: Readonly<Record<ControlledPrescriptionMissingField, string>> = {
  PATIENT_ADDRESS: "o endereço completo do paciente (logradouro, número, bairro, cidade e UF)",
  CLINIC_PHONE: "o telefone da clínica (configure em Administração)",
  ITEM_QUANTITY: "a quantidade de cada medicamento",
  ITEM_DURATION: "a duração do tratamento de cada medicamento (em dias, semanas ou meses)",
  STRUCTURED_ITEMS: "os medicamentos como itens da receita, com quantidade e duração",
};

function joinPtBr(parts: readonly string[]): string {
  const last = parts[parts.length - 1];
  return parts.length <= 1 || last === undefined
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} e ${last}`;
}

function incompleteRejection(
  missing: readonly ControlledPrescriptionMissingField[],
): PrescriptionIssuanceRejection {
  const required = joinPtBr(missing.map((field) => MISSING_FIELD_TEXT_PT[field]));
  return {
    code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
    message: `A Receita de Controle Especial exige ${required}. Complete os dados para emitir.`,
    missing,
  };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Controlled substances in the free text: one the system cannot print blocks like an item
 * (`itemIndex` -1); a C1/C5 one must be a structured item, since the RCE needs its quantity
 * and duration, unless it only restates a structured item's substance.
 */
function checkFreeTextControlled(
  freeText: readonly string[],
  request: PrescriptionIssuanceRequest,
  itemBlocked: readonly BlockedControlledItem[],
): PrescriptionIssuanceRejection | null {
  const structured = new Set(
    request.items.flatMap((item) =>
      findControlledSubstances(item.medication).map((found) => found.substanceDcb),
    ),
  );
  const unstructured = controlledSubstancesInFreeText(freeText).filter(
    (substance) => !structured.has(substance.substanceDcb),
  );
  const freeTextBlocked = unstructured
    .filter((substance) => !isPrintableControlledForm(substance.requiredForm))
    .map((substance) => ({
      itemIndex: -1,
      medication: capitalize(substance.substanceDcb),
      list: substance.list,
      requiredForm: substance.requiredForm,
    }));
  if (itemBlocked.length > 0 || freeTextBlocked.length > 0) {
    return formRequiredRejection([...itemBlocked, ...freeTextBlocked]);
  }
  return unstructured.length > 0 ? incompleteRejection(["STRUCTURED_ITEMS"]) : null;
}

function hasText(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && value.trim().length > 0;
}

/** Treatment length in days from text such as "30 dias", "8 semanas" or "2 meses"; null when absent. */
export function parseTreatmentDays(duration: string | undefined): number | null {
  const match = /(\d+)\s*(dias?|semanas?|mes|meses)\b/.exec(normalizeSearchText(duration ?? ""));
  if (match === null) {
    return null;
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? "";
  if (unit.startsWith("dia")) {
    return amount;
  }
  return unit.startsWith("semana") ? amount * 7 : amount * 30;
}

/** The fields a Receita de Controle Especial must carry (spec 01, model of the Anexo XVII). */
function checkRceCompleteness(
  items: readonly PrescriptionIssuanceItem[],
  facts: PrescriptionIssuanceFacts,
): PrescriptionIssuanceRejection | null {
  const missing: ControlledPrescriptionMissingField[] = [];
  const address = facts.patientAddress;
  const addressParts = [
    address.street,
    address.number,
    address.neighborhood,
    address.city,
    address.uf,
  ];
  if (!addressParts.every(hasText)) {
    missing.push("PATIENT_ADDRESS");
  }
  if (!hasText(facts.clinicPhone)) {
    missing.push("CLINIC_PHONE");
  }
  if (items.some((item) => !/\d/.test(item.quantity ?? ""))) {
    missing.push("ITEM_QUANTITY");
  }
  if (items.some((item) => parseTreatmentDays(item.duration) === null)) {
    missing.push("ITEM_DURATION");
  }
  if (missing.length > 0) {
    return incompleteRejection(missing);
  }

  const c1Substances = new Set(items.flatMap((item) => [...c1SubstancesOf(item)]));
  if (c1Substances.size > MAX_C1_SUBSTANCES_PER_PRESCRIPTION) {
    return {
      code: "CONTROLLED_C1_SUBSTANCE_LIMIT_EXCEEDED",
      message: `Cada Receita de Controle Especial pode conter no máximo ${MAX_C1_SUBSTANCES_PER_PRESCRIPTION} substâncias da lista C1 (${PORTARIA_344}, art. 57). Esta receita tem ${c1Substances.size}: ${joinPtBr([...c1Substances])}.`,
    };
  }

  const overLimit = items.filter(
    (item) => (parseTreatmentDays(item.duration) ?? 0) > MAX_CONTROLLED_TREATMENT_DAYS,
  );
  if (overLimit.length === 0) {
    return null;
  }
  const listed = overLimit.map((item) => `${item.medication} (${item.duration ?? ""})`).join("; ");
  return {
    code: "CONTROLLED_TREATMENT_LIMIT_EXCEEDED",
    message: `A Receita de Controle Especial permite no máximo ${MAX_CONTROLLED_TREATMENT_DAYS} dias de tratamento (${PORTARIA_344}). Ajuste a duração de: ${listed}.`,
  };
}

/** Indexed by the category the items require. */
const CATEGORY_MISMATCH_MESSAGES_PT: Readonly<Record<PrescriptionCategory, string>> = {
  ANTIMICROBIAL:
    "Esta receita contém antimicrobiano e deve ser emitida como Receituário de Antimicrobianos (2 vias — RDC ANVISA nº 471/2021).",
  CONTROLLED_SPECIAL: `Esta receita contém medicamento de controle especial e deve ser emitida como Receituário de Controle Especial (2 vias — ${PORTARIA_344}).`,
  SIMPLE:
    "O Receituário de Controle Especial só pode conter medicamentos das listas C1 ou C5 reconhecidos pelo sistema.",
};

export type LegalAssessment =
  | {
      readonly ok: true;
      readonly category: PrescriptionCategory;
      readonly classifiedItems: readonly ClassifiedPrescriptionItem[];
    }
  | { readonly ok: false; readonly rejection: PrescriptionIssuanceRejection };

function indexesWhere(
  items: readonly ClassifiedItem[],
  predicate: (item: ClassifiedItem) => boolean,
): number[] {
  return items.flatMap((item, index) => (predicate(item) ? [index] : []));
}

function blockedItemsOf(
  request: PrescriptionIssuanceRequest,
  classified: readonly ClassifiedItem[],
): BlockedControlledItem[] {
  return classified.flatMap((item, itemIndex): BlockedControlledItem[] => {
    const controlled = item.controlled;
    if (!isBlockedClassification(controlled)) {
      return [];
    }
    const medication = request.items[itemIndex]?.medication ?? "";
    return [
      { itemIndex, medication, list: controlled.list, requiredForm: controlled.requiredForm },
    ];
  });
}

/**
 * Pending clinical validation: a Receita de Controle Especial carries only C1/C5 items,
 * never mixed with other medications, and anything the system cannot print blocks.
 */
function assessControlledPrescription(
  request: PrescriptionIssuanceRequest,
  freeText: readonly string[],
  facts: PrescriptionIssuanceFacts,
): LegalAssessment {
  const classified = request.items.map(classifyPrescriptionItem);
  const freeTextRejection = checkFreeTextControlled(
    freeText,
    request,
    blockedItemsOf(request, classified),
  );
  if (freeTextRejection !== null) {
    return { ok: false, rejection: freeTextRejection };
  }

  const controlledIndexes = indexesWhere(
    classified,
    (item) => item.category === "CONTROLLED_SPECIAL",
  );
  const otherIndexes = indexesWhere(classified, (item) => item.category !== "CONTROLLED_SPECIAL");
  const freeTextAntimicrobial = freeTextNamesAntimicrobial(freeText);
  // An antimicrobial in the free text of an RCE has to become an item, which then splits off.
  if (controlledIndexes.length > 0 && freeTextAntimicrobial) {
    return { ok: false, rejection: incompleteRejection(["STRUCTURED_ITEMS"]) };
  }
  const othersCategory: PrescriptionCategory =
    freeTextAntimicrobial || classified.some((item) => item.category === "ANTIMICROBIAL")
      ? "ANTIMICROBIAL"
      : "SIMPLE";
  if (controlledIndexes.length > 0 && otherIndexes.length > 0) {
    return {
      ok: false,
      rejection: {
        code: "PRESCRIPTION_CATEGORY_MIXED",
        message:
          "Medicamentos de controle especial não podem ser emitidos na mesma receita que outros medicamentos. Separe em receitas distintas.",
        groups: [
          { category: "CONTROLLED_SPECIAL", itemIndexes: controlledIndexes },
          { category: othersCategory, itemIndexes: otherIndexes },
        ],
      },
    };
  }

  const derived: PrescriptionCategory =
    controlledIndexes.length > 0 ? "CONTROLLED_SPECIAL" : othersCategory;
  const requested = request.requestedCategory ?? derived;
  // The doctor may mark an antimicrobial the catalog does not know; nothing else may differ.
  const category: PrescriptionCategory =
    requested === "ANTIMICROBIAL" && derived === "SIMPLE" ? "ANTIMICROBIAL" : derived;
  if (requested !== category) {
    return {
      ok: false,
      rejection: {
        code: "PRESCRIPTION_CATEGORY_MISMATCH",
        message: CATEGORY_MISMATCH_MESSAGES_PT[derived],
        derivedCategory: derived,
      },
    };
  }

  const incomplete =
    category === "CONTROLLED_SPECIAL" ? checkRceCompleteness(request.items, facts) : null;
  if (incomplete !== null) {
    return { ok: false, rejection: incomplete };
  }

  return {
    ok: true,
    category,
    classifiedItems: classified.map(({ catalogId, controlled }) => ({ catalogId, controlled })),
  };
}

/** Portaria 344 forms, category and completeness of the RCE, over the request's printed text. */
export function assessPrescriptionLegality(
  request: PrescriptionIssuanceRequest,
  facts: PrescriptionIssuanceFacts,
): LegalAssessment {
  return assessControlledPrescription(
    request,
    printedFreeTextOf(request.body, request.items),
    facts,
  );
}

export type PrescriptionSafetyOutcome =
  | {
      readonly outcome: "REVIEWED";
      readonly safetyReview: PrescriptionSafetyReview;
      /** The CRITICAL alerts issued over; empty when nothing was overridden. */
      readonly overriddenAlerts: readonly OverriddenAlert[];
    }
  | {
      readonly outcome: "SAFETY_ACK_REQUIRED";
      readonly alerts: readonly PrescriptionSafetyAlert[];
    };

/**
 * CRITICAL alerts (allergy, cross-reactivity or interaction) block issuance unless the
 * override acknowledges every one of them by id. WARNING alerts are recorded, never block.
 * Every printed free-text line (body and item details) is evaluated as a prescribed medication.
 */
export function reviewPrescriptionSafety(
  request: PrescriptionIssuanceRequest,
  facts: PatientSafetyFacts,
): PrescriptionSafetyOutcome {
  const freeText = printedFreeTextOf(request.body, request.items);
  const alerts = withoutFreeTextDuplicates(
    evaluatePrescriptionSafetyWithReports({
      prescribedMedications: [...request.items.map((item) => item.medication), ...freeText],
      activeAllergies: facts.activeAllergies,
      activeMedications: facts.activeMedications,
    }),
    freeText,
  );
  const criticalAlerts = alerts.filter((alert) => alert.severity === "CRITICAL");
  const acknowledgedIds = new Set(request.safetyOverride?.acknowledgedAlertIds ?? []);

  if (criticalAlerts.some((alert) => !acknowledgedIds.has(alert.id))) {
    return { outcome: "SAFETY_ACK_REQUIRED", alerts };
  }

  const reviewedAlerts = alerts.map(({ id, kind, severity }) => ({ id, kind, severity }));
  if (criticalAlerts.length === 0 || request.safetyOverride === undefined) {
    return { outcome: "REVIEWED", safetyReview: { alerts: reviewedAlerts }, overriddenAlerts: [] };
  }

  return {
    outcome: "REVIEWED",
    safetyReview: {
      alerts: reviewedAlerts,
      override: {
        acknowledgedAlertIds: criticalAlerts.map((alert) => alert.id),
        justification: request.safetyOverride.justification,
      },
    },
    overriddenAlerts: alerts.flatMap(({ id, kind, severity }, alertIndex) =>
      severity === "CRITICAL" ? [{ id, kind, alertIndex }] : [],
    ),
  };
}

/** Legal rules first (`assessPrescriptionLegality`), then safety (`reviewPrescriptionSafety`). */
export function decidePrescriptionIssuance(
  request: PrescriptionIssuanceRequest,
  facts: PrescriptionIssuanceFacts,
): PrescriptionIssuanceDecision {
  const legal = assessPrescriptionLegality(request, facts);
  if (!legal.ok) {
    return { outcome: "REJECT", rejection: legal.rejection };
  }
  const safety = reviewPrescriptionSafety(request, facts);
  if (safety.outcome === "SAFETY_ACK_REQUIRED") {
    return safety;
  }
  return {
    outcome: "ISSUE",
    category: legal.category,
    classifiedItems: legal.classifiedItems,
    safetyReview: safety.safetyReview,
    overriddenAlerts: safety.overriddenAlerts,
  };
}
