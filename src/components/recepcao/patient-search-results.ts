import { CPF_PREFIX_MIN_DIGITS, isTooShortCpfTerm } from "@/lib/patients/patient-search-terms";
import { formatCpf } from "@/lib/validators/br";
import { formatPhoneBr } from "./types";
import type { PatientListItemDto } from "./types";

/** What a search result shows beside the name: the formatted CPF, else the formatted phone. */
export function patientSearchContact(patient: PatientListItemDto): string {
  return patient.cpf !== null ? formatCpf(patient.cpf) : formatPhoneBr(patient.phone);
}

/** The empty state of a patient search: a CPF too short to search by prefix asks for more digits. */
export function patientSearchEmptyMessage(term: string): string {
  return isTooShortCpfTerm(term)
    ? `Digite pelo menos ${CPF_PREFIX_MIN_DIGITS} dígitos do CPF`
    : "Nenhum paciente encontrado.";
}
