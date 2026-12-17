import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import { isValidCpf, stripNonDigits } from "@/lib/validators/br";

export const BRAZILIAN_UFS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;

export type BrazilianUf = (typeof BRAZILIAN_UFS)[number];

export function toBrazilianUf(value: string): BrazilianUf | null {
  return BRAZILIAN_UFS.find((uf) => uf === value) ?? null;
}

export const BIOLOGICAL_SEX_OPTIONS: ReadonlyArray<{
  readonly value: BiologicalSex;
  readonly label: string;
}> = [
  { value: "FEMALE", label: "Feminino" },
  { value: "MALE", label: "Masculino" },
  { value: "INTERSEX", label: "Intersexo" },
  { value: "UNKNOWN", label: "Não informado" },
];

export const RACE_COLOR_OPTIONS: ReadonlyArray<{
  readonly value: RaceColor;
  readonly label: string;
}> = [
  { value: "BRANCA", label: "Branca" },
  { value: "PRETA", label: "Preta" },
  { value: "PARDA", label: "Parda" },
  { value: "AMARELA", label: "Amarela" },
  { value: "INDIGENA", label: "Indígena" },
  { value: "UNINFORMED", label: "Prefiro não informar" },
];

/** What the patient typed, as shown (masked); {@link buildOnboardingPayload} normalises it. */
export interface OnboardingValues {
  readonly fullName: string;
  readonly socialName: string;
  readonly cpf: string;
  readonly birthDate: string;
  readonly biologicalSex: BiologicalSex | "";
  readonly raceColor: RaceColor;
  readonly motherName: string;
  readonly motherNameUnknown: boolean;
  readonly phone: string;
  readonly phoneIsWhatsapp: boolean;
  readonly email: string;
  readonly addressCep: string;
  readonly addressStreet: string;
  readonly addressNumber: string;
  readonly addressComplement: string;
  readonly addressNeighborhood: string;
  readonly addressCity: string;
  readonly addressUf: BrazilianUf;
  readonly emergencyContactName: string;
  readonly emergencyContactPhone: string;
  readonly reportedAllergies: string;
  readonly guardianName: string;
  readonly guardianRelationship: string;
  readonly guardianCpf: string;
  /** Parte A: the patient read the clinic's privacy notice (required, not a consent). */
  readonly privacyNoticeAcknowledged: boolean;
  /** Parte B: optional consents, unticked by default. */
  readonly consentReminders: boolean;
  readonly consentImageUse: boolean;
}

export const INITIAL_ONBOARDING_VALUES: OnboardingValues = {
  fullName: "",
  socialName: "",
  cpf: "",
  birthDate: "",
  biologicalSex: "",
  raceColor: "UNINFORMED",
  motherName: "",
  motherNameUnknown: false,
  phone: "",
  phoneIsWhatsapp: true,
  email: "",
  addressCep: "",
  addressStreet: "",
  addressNumber: "",
  addressComplement: "",
  addressNeighborhood: "",
  addressCity: "",
  addressUf: "BA",
  emergencyContactName: "",
  emergencyContactPhone: "",
  reportedAllergies: "",
  guardianName: "",
  guardianRelationship: "",
  guardianCpf: "",
  privacyNoticeAcknowledged: false,
  consentReminders: false,
  consentImageUse: false,
};

/** Field-level messages, keyed by the field's `name` (the server's `details[].path` too). */
export type OnboardingErrors = Readonly<Record<string, string>>;

/** The form's fields in reading order, to focus the first one with an error. */
export const ONBOARDING_FIELD_ORDER: readonly string[] = [
  "fullName",
  "cpf",
  "birthDate",
  "biologicalSex",
  "motherName",
  "guardianName",
  "guardianRelationship",
  "guardianCpf",
  "phone",
  "email",
  "addressCep",
  "emergencyContactPhone",
  "privacyNoticeAcknowledged",
];

/** Whether a `YYYY-MM-DD` birth date is under 18 years before today in Salvador. */
export function isMinorBirthDate(birthDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  const todayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bahia",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  if (match === null || todayMatch === null) {
    return false;
  }
  const [birthYear, birthMonth, birthDay] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const [todayYear, todayMonth, todayDay] = [
    Number(todayMatch[1]),
    Number(todayMatch[2]),
    Number(todayMatch[3]),
  ];
  let age = todayYear - birthYear;
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) {
    age -= 1;
  }
  return age >= 0 && age < 18;
}

function isPhoneDigits(digits: string): boolean {
  return digits.length >= 10 && digits.length <= 13;
}

/** The same checks the server makes, so most mistakes are caught before sending. */
export function validateOnboarding(values: OnboardingValues, isMinor: boolean): OnboardingErrors {
  const errors: Record<string, string> = {};

  if (values.fullName.trim().length < 2) {
    errors.fullName = "Informe seu nome completo.";
  }
  const cpfDigits = stripNonDigits(values.cpf);
  if (cpfDigits.length > 0 && !isValidCpf(cpfDigits)) {
    errors.cpf = "CPF inválido. Confira os 11 dígitos.";
  }
  if (values.birthDate.trim().length === 0) {
    errors.birthDate = "Informe a data de nascimento.";
  }
  if (values.biologicalSex === "") {
    errors.biologicalSex = "Selecione o sexo biológico.";
  }
  if (!values.motherNameUnknown && values.motherName.trim().length < 2) {
    errors.motherName = 'Informe o nome da mãe ou marque "Não consta".';
  }
  if (!isPhoneDigits(stripNonDigits(values.phone))) {
    errors.phone = "Informe um telefone válido com DDD.";
  }
  const emergencyDigits = stripNonDigits(values.emergencyContactPhone);
  if (emergencyDigits.length > 0 && !isPhoneDigits(emergencyDigits)) {
    errors.emergencyContactPhone = "Informe um telefone de emergência válido com DDD.";
  }
  const cepDigits = stripNonDigits(values.addressCep);
  if (cepDigits.length > 0 && cepDigits.length !== 8) {
    errors.addressCep = "CEP inválido. Informe 8 dígitos.";
  }
  if (isMinor) {
    if (values.guardianName.trim().length < 2) {
      errors.guardianName = "Informe o nome completo do responsável legal.";
    }
    if (values.guardianRelationship.trim().length < 2) {
      errors.guardianRelationship = "Informe o vínculo do responsável legal.";
    }
    const guardianCpfDigits = stripNonDigits(values.guardianCpf);
    if (guardianCpfDigits.length > 0 && !isValidCpf(guardianCpfDigits)) {
      errors.guardianCpf = "CPF do responsável inválido.";
    }
  }
  if (!values.privacyNoticeAcknowledged) {
    errors.privacyNoticeAcknowledged =
      "Confirme que leu o Aviso de Privacidade para enviar o pré-cadastro.";
  }
  return errors;
}

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function optionalDigits(value: string): string | null {
  const digits = stripNonDigits(value);
  return digits.length > 0 ? digits : null;
}

/** The body of `POST /api/public/cadastro/{token}`. */
export function buildOnboardingPayload(
  values: OnboardingValues,
  isMinor: boolean,
  addressIbgeCode: string | null,
) {
  const cepDigits = stripNonDigits(values.addressCep);
  return {
    fullName: values.fullName.trim(),
    socialName: optional(values.socialName),
    cpf: optionalDigits(values.cpf),
    birthDate: values.birthDate,
    biologicalSex: values.biologicalSex,
    raceColor: values.raceColor,
    motherName: values.motherNameUnknown ? null : values.motherName.trim(),
    motherNameUnknown: values.motherNameUnknown,
    phone: stripNonDigits(values.phone),
    phoneIsWhatsapp: values.phoneIsWhatsapp,
    email: optional(values.email),
    addressCep: cepDigits.length === 8 ? cepDigits : null,
    addressStreet: optional(values.addressStreet),
    addressNumber: optional(values.addressNumber),
    addressComplement: optional(values.addressComplement),
    addressNeighborhood: optional(values.addressNeighborhood),
    addressCity: optional(values.addressCity),
    addressIbgeCode,
    addressUf: values.addressUf,
    emergencyContactName: optional(values.emergencyContactName),
    emergencyContactPhone: optionalDigits(values.emergencyContactPhone),
    guardianName: isMinor ? optional(values.guardianName) : null,
    guardianRelationship: isMinor ? optional(values.guardianRelationship) : null,
    guardianCpf: isMinor ? optionalDigits(values.guardianCpf) : null,
    reportedAllergies: optional(values.reportedAllergies),
    privacyNoticeAcknowledged: true as const,
    optionalConsents: [
      ...(values.consentReminders ? (["REMINDERS"] as const) : []),
      ...(values.consentImageUse ? (["IMAGE_USE"] as const) : []),
    ],
  };
}
