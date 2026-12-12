import { z } from "zod";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import { calculateAgeYears, isMinorBirthDate } from "@/lib/patients/patient-schemas";
import { formatCns, formatCpf, isValidCns, isValidCpf, stripNonDigits } from "@/lib/validators/br";
import { formatPhoneBr } from "./types";
import type { PatientDetailDto } from "./types";

/** What the reception types in the patient form; masks applied, nothing trimmed yet. */
export interface PatientFormState {
  readonly fullName: string;
  readonly socialName: string;
  readonly cpf: string;
  readonly cns: string;
  readonly birthDate: string;
  readonly biologicalSex: BiologicalSex;
  readonly raceColor: RaceColor;
  readonly motherName: string;
  readonly motherNameUnknown: boolean;
  readonly phone: string;
  readonly phoneIsWhatsapp: boolean;
  readonly email: string;
  readonly addressCep: string;
  readonly addressStreet: string;
  readonly addressNumber: string;
  readonly addressNeighborhood: string;
  readonly addressCity: string;
  readonly addressUf: string;
  readonly guardianName: string;
  readonly guardianRelationship: string;
  readonly emergencyContactName: string;
  readonly emergencyContactPhone: string;
}

export type PatientFormField = keyof PatientFormState;

export type PatientFormErrors = Partial<Record<PatientFormField, string>>;

export const EMPTY_PATIENT_FORM: PatientFormState = {
  fullName: "",
  socialName: "",
  cpf: "",
  cns: "",
  birthDate: "",
  biologicalSex: "FEMALE",
  raceColor: "UNINFORMED",
  motherName: "",
  motherNameUnknown: false,
  phone: "",
  phoneIsWhatsapp: true,
  email: "",
  addressCep: "",
  addressStreet: "",
  addressNumber: "",
  addressNeighborhood: "",
  addressCity: "",
  addressUf: "BA",
  guardianName: "",
  guardianRelationship: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
};

/** The form of a patient being edited, from `GET /api/v1/patients/:id`. */
export function patientFormFromDetail(detail: PatientDetailDto): PatientFormState {
  return {
    fullName: detail.fullName,
    socialName: detail.socialName ?? "",
    cpf: detail.cpf !== null ? formatCpf(detail.cpf) : "",
    cns: detail.cns !== null ? formatCns(detail.cns) : "",
    birthDate: detail.birthDate,
    biologicalSex: detail.biologicalSex,
    raceColor: detail.raceColor,
    motherName: detail.motherName ?? "",
    motherNameUnknown: detail.motherName === null || detail.motherName.trim().length === 0,
    phone: formatPhoneBr(detail.phone),
    phoneIsWhatsapp: detail.phoneIsWhatsapp,
    email: detail.email ?? "",
    addressCep: detail.addressCep ?? "",
    addressStreet: detail.addressStreet ?? "",
    addressNumber: detail.addressNumber ?? "",
    addressNeighborhood: detail.addressNeighborhood ?? "",
    addressCity: detail.addressCity ?? "",
    addressUf: detail.addressUf ?? "BA",
    guardianName: detail.guardianName ?? "",
    guardianRelationship: detail.guardianRelationship ?? "",
    emergencyContactName: detail.emergencyContactName ?? "",
    emergencyContactPhone:
      detail.emergencyContactPhone !== null ? formatPhoneBr(detail.emergencyContactPhone) : "",
  };
}

/** The age in whole years, or `null` while the birth date is incomplete. */
export function formAgeYears(state: PatientFormState): number | null {
  if (state.birthDate.length !== 10) return null;
  const age = calculateAgeYears(state.birthDate);
  return age >= 0 ? age : null;
}

export function isMinorForm(state: PatientFormState): boolean {
  return state.birthDate.length === 10 && isMinorBirthDate(state.birthDate);
}

/** The CNS typed digit by digit, grouped as on the card: `000 0000 0000 0000`. */
export function formatCnsInput(raw: string): string {
  const digits = stripNonDigits(raw).slice(0, 15);
  const groups = [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7, 11), digits.slice(11)];
  return groups.filter((group) => group.length > 0).join(" ");
}

const emailSchema = z.string().email();

function isBlank(value: string): boolean {
  return value.trim().length === 0;
}

/**
 * The form's own checks, in pt-BR, before anything is sent. The server validates again; these
 * only spare the reception a round trip for what the form can already see.
 */
export function validatePatientForm(state: PatientFormState): PatientFormErrors {
  const errors: PatientFormErrors = {};
  if (isBlank(state.fullName)) errors.fullName = "Informe o nome completo.";
  if (state.birthDate.length !== 10) errors.birthDate = "Informe a data de nascimento.";
  if (!isBlank(state.cpf) && !isValidCpf(state.cpf)) {
    errors.cpf = "CPF inválido. Confira os 11 dígitos.";
  }
  if (!isBlank(state.cns) && !isValidCns(state.cns)) {
    errors.cns = "CNS inválido. Confira os 15 dígitos do cartão.";
  }
  if (stripNonDigits(state.phone).length < 10) {
    errors.phone = "Informe o telefone com DDD.";
  }
  if (!state.motherNameUnknown && isBlank(state.motherName)) {
    errors.motherName = "Informe o nome da mãe ou marque que é desconhecido.";
  }
  if (!isBlank(state.email) && !emailSchema.safeParse(state.email.trim()).success) {
    errors.email = "E-mail inválido. Use o formato nome@exemplo.com.br.";
  }
  if (
    !isBlank(state.emergencyContactPhone) &&
    stripNonDigits(state.emergencyContactPhone).length < 10
  ) {
    errors.emergencyContactPhone = "Informe o telefone de emergência com DDD.";
  }
  if (isMinorForm(state)) {
    if (isBlank(state.guardianName)) errors.guardianName = "Informe o nome do responsável legal.";
    if (isBlank(state.guardianRelationship)) {
      errors.guardianRelationship = "Informe o vínculo do responsável.";
    }
  }
  return errors;
}

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The body of `POST /api/v1/patients` and `PATCH /api/v1/patients/:id`. */
export function patientPayload(state: PatientFormState): Record<string, string | boolean | null> {
  const payload: Record<string, string | boolean | null> = {
    fullName: state.fullName.trim(),
    socialName: optional(state.socialName),
    cpf: optional(state.cpf),
    cns: optional(state.cns),
    birthDate: state.birthDate,
    biologicalSex: state.biologicalSex,
    raceColor: state.raceColor,
    motherNameUnknown: state.motherNameUnknown,
    motherName: state.motherNameUnknown ? null : optional(state.motherName),
    phone: state.phone.trim(),
    phoneIsWhatsapp: state.phoneIsWhatsapp,
    email: optional(state.email),
    addressCep: optional(state.addressCep),
    addressStreet: optional(state.addressStreet),
    addressNumber: optional(state.addressNumber),
    addressNeighborhood: optional(state.addressNeighborhood),
    addressCity: optional(state.addressCity),
    addressUf: optional(state.addressUf),
    emergencyContactName: optional(state.emergencyContactName),
    emergencyContactPhone: optional(state.emergencyContactPhone),
  };
  if (isMinorForm(state)) {
    payload.guardianName = optional(state.guardianName);
    payload.guardianRelationship = optional(state.guardianRelationship);
  }
  return payload;
}

/** The name the reception calls the patient by: the social name when there is one. */
export function formDisplayName(state: PatientFormState): string {
  return optional(state.socialName) ?? state.fullName.trim();
}
