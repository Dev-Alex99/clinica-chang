import { normalizeSearchText } from "@/lib/catalogs/normalize-search-text";
import { c1SubstancesOf, MAX_C1_SUBSTANCES_PER_PRESCRIPTION } from "./prescription-grouping";
import type {
  ControlledPrescriptionMissingField,
  PrescriptionIssuanceFacts,
  PrescriptionIssuanceItem,
  PrescriptionIssuanceRejection,
} from "./prescription-issuance-policy";

/**
 * What a Receita de Controle Especial must carry and the Portaria 344 limits on what it may hold
 * (quantity, duration, number of C1 substances). Pure; used by the issuance policy.
 */

export const PORTARIA_344 = "Portaria SVS/MS nº 344/1998";

/** Pending clinical validation: exceeding 60 days of treatment blocks (it is not a warning). */
export const MAX_CONTROLLED_TREATMENT_DAYS = 60;

const MISSING_FIELD_TEXT_PT: Readonly<Record<ControlledPrescriptionMissingField, string>> = {
  PATIENT_ADDRESS: "o endereço completo do paciente (logradouro, número, bairro, cidade e UF)",
  CLINIC_PHONE: "o telefone da clínica (configure em Administração)",
  ITEM_QUANTITY: "a quantidade de cada medicamento",
  ITEM_DURATION: "a duração do tratamento de cada medicamento (em dias, semanas ou meses)",
  STRUCTURED_ITEMS: "os medicamentos como itens da receita, com quantidade e duração",
};

export function joinPtBr(parts: readonly string[]): string {
  const last = parts[parts.length - 1];
  return parts.length <= 1 || last === undefined
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} e ${last}`;
}

export function incompleteRejection(
  missing: readonly ControlledPrescriptionMissingField[],
): PrescriptionIssuanceRejection {
  const required = joinPtBr(missing.map((field) => MISSING_FIELD_TEXT_PT[field]));
  return {
    code: "CONTROLLED_PRESCRIPTION_INCOMPLETE",
    message: `A Receita de Controle Especial exige ${required}. Complete os dados para emitir.`,
    missing,
  };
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
export function checkRceCompleteness(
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
