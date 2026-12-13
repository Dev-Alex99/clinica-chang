import { z } from "zod";
import { BIOLOGICAL_SEXES, RACE_COLORS } from "@/db/schema/enums";
import { isValidCns, isValidCpf, stripNonDigits } from "@/lib/validators/br";

/** Longest name the cadastro takes (full, social, mother's, guardian's); the form caps at it. */
export const PATIENT_NAME_MAX_LENGTH = 200;

/** Longest patient search term; the search field caps at it. */
export const PATIENT_SEARCH_MAX_LENGTH = 120;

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

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const NATIONALITY_CODE_REGEX = /^[A-Z]{3}$/;
/** The earliest birth year accepted; the form's date field starts at its 1 January. */
export const MIN_BIRTH_YEAR = 1900;
export const MIN_BIRTH_DATE = `${MIN_BIRTH_YEAR}-01-01`;
const ADULT_AGE_YEARS = 18;
const CLINIC_TIMEZONE = "America/Bahia";

function getTodayPartsInClinicTimezone(referenceDate: Date = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const formatted = formatter.format(referenceDate);
  const match = ISO_DATE_REGEX.exec(formatted);
  if (match === null) {
    return {
      year: referenceDate.getUTCFullYear(),
      month: referenceDate.getUTCMonth() + 1,
      day: referenceDate.getUTCDate(),
    };
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/**
 * Parses a strict YYYY-MM-DD calendar date and verifies it is a real Gregorian date.
 */
export function parseIsoCalendarDate(
  value: string,
): { year: number; month: number; day: number } | null {
  const match = ISO_DATE_REGEX.exec(value);
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Calculates full age in years from a YYYY-MM-DD birth date relative to the clinic timezone (America/Bahia).
 */
export function calculateAgeYears(birthDate: string, referenceDate: Date = new Date()): number {
  const parsed = parseIsoCalendarDate(birthDate);
  if (parsed === null) {
    return -1;
  }

  const today = getTodayPartsInClinicTimezone(referenceDate);
  let age = today.year - parsed.year;
  if (today.month < parsed.month || (today.month === parsed.month && today.day < parsed.day)) {
    age -= 1;
  }
  return age;
}

export function isMinorBirthDate(birthDate: string, referenceDate: Date = new Date()): boolean {
  const age = calculateAgeYears(birthDate, referenceDate);
  return age >= 0 && age < ADULT_AGE_YEARS;
}

function isFutureIsoDate(value: string, referenceDate: Date = new Date()): boolean {
  const parsed = parseIsoCalendarDate(value);
  if (parsed === null) {
    return false;
  }
  const today = getTodayPartsInClinicTimezone(referenceDate);
  if (parsed.year !== today.year) {
    return parsed.year > today.year;
  }
  if (parsed.month !== today.month) {
    return parsed.month > today.month;
  }
  return parsed.day > today.day;
}

function normalizeNullableTrimmedString(maxLength: number, labelPtBr: string) {
  return z
    .string()
    .trim()
    .max(maxLength, { message: `${labelPtBr} deve ter no máximo ${maxLength} caracteres.` })
    .transform((value) => (value.length === 0 ? null : value))
    .nullable();
}

const optionalCpfField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || isValidCpf(value), {
    message: "CPF inválido.",
  })
  .nullable();

const optionalGuardianCpfField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || isValidCpf(value), {
    message: "CPF do responsável inválido.",
  })
  .nullable();

const optionalCnsField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || isValidCns(value), {
    message: "CNS inválido.",
  })
  .nullable();

const requiredPhoneField = z
  .string()
  .trim()
  .transform(stripNonDigits)
  .refine((value) => value.length >= 10 && value.length <= 13, {
    message: "Telefone inválido. Informe DDD e número com 10 a 13 dígitos.",
  });

const optionalPhoneField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || (value.length >= 10 && value.length <= 13), {
    message: "Telefone de emergência inválido. Informe DDD e número com 10 a 13 dígitos.",
  })
  .nullable();

const optionalCepField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || value.length === 8, {
    message: "CEP inválido. Informe 8 dígitos.",
  })
  .nullable();

const optionalIbgeCodeField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
  .refine((value) => value === null || value.length === 7, {
    message: "Código IBGE inválido. Informe 7 dígitos.",
  })
  .nullable();

const optionalEmailField = z
  .string()
  .trim()
  .max(255, { message: "E-mail deve ter no máximo 255 caracteres." })
  .transform((value) => (value.length === 0 ? null : value.toLowerCase()))
  .refine((value) => value === null || z.string().email().safeParse(value).success, {
    message: "E-mail inválido.",
  })
  .nullable();

const optionalUfField = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : value.toUpperCase()))
  .refine((value) => value === null || (BRAZILIAN_UFS as readonly string[]).includes(value), {
    message: "UF inválida.",
  })
  .nullable();

const birthDateField = z
  .string()
  .trim()
  .refine((value) => parseIsoCalendarDate(value) !== null, {
    message: "Data de nascimento inválida. Use o formato AAAA-MM-DD.",
  })
  .refine(
    (value) => {
      const parsed = parseIsoCalendarDate(value);
      return parsed !== null && parsed.year >= MIN_BIRTH_YEAR;
    },
    { message: `Data de nascimento deve ser a partir de ${MIN_BIRTH_YEAR}.` },
  )
  .refine((value) => !isFutureIsoDate(value), {
    message: "Data de nascimento não pode ser futura.",
  });

const nationalityCodeField = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => NATIONALITY_CODE_REGEX.test(value), {
    message: "Código de nacionalidade inválido. Use 3 letras (ex: BRA).",
  });

const patientBaseObjectSchema = z.object({
  cpf: optionalCpfField.optional(),
  cns: optionalCnsField.optional(),
  fullName: z
    .string({ required_error: "Nome completo é obrigatório." })
    .trim()
    .min(2, { message: "Nome completo deve ter pelo menos 2 caracteres." })
    .max(PATIENT_NAME_MAX_LENGTH, {
      message: `Nome completo deve ter no máximo ${PATIENT_NAME_MAX_LENGTH} caracteres.`,
    }),
  socialName: normalizeNullableTrimmedString(PATIENT_NAME_MAX_LENGTH, "Nome social").optional(),
  birthDate: birthDateField,
  biologicalSex: z.enum(BIOLOGICAL_SEXES, {
    errorMap: () => ({ message: "Sexo biológico inválido." }),
  }),
  genderIdentity: normalizeNullableTrimmedString(30, "Identidade de gênero").optional(),
  raceColor: z
    .enum(RACE_COLORS, {
      errorMap: () => ({ message: "Raça/cor inválida." }),
    })
    .default("UNINFORMED"),
  motherName: normalizeNullableTrimmedString(PATIENT_NAME_MAX_LENGTH, "Nome da mãe").optional(),
  motherNameUnknown: z.boolean().optional().default(false),
  nationalityCode: nationalityCodeField.default("BRA"),
  maritalStatus: normalizeNullableTrimmedString(20, "Estado civil").optional(),
  occupation: normalizeNullableTrimmedString(120, "Ocupação").optional(),
  phone: requiredPhoneField,
  phoneIsWhatsapp: z.boolean().default(true),
  email: optionalEmailField.optional(),
  addressCep: optionalCepField.optional(),
  addressStreet: normalizeNullableTrimmedString(200, "Logradouro").optional(),
  addressNumber: normalizeNullableTrimmedString(20, "Número").optional(),
  addressComplement: normalizeNullableTrimmedString(120, "Complemento").optional(),
  addressNeighborhood: normalizeNullableTrimmedString(120, "Bairro").optional(),
  addressCity: normalizeNullableTrimmedString(120, "Município").optional(),
  addressIbgeCode: optionalIbgeCodeField.optional(),
  addressUf: optionalUfField.default("BA"),
  guardianName: normalizeNullableTrimmedString(
    PATIENT_NAME_MAX_LENGTH,
    "Nome do responsável",
  ).optional(),
  guardianCpf: optionalGuardianCpfField.optional(),
  guardianRelationship: normalizeNullableTrimmedString(30, "Vínculo do responsável").optional(),
  emergencyContactName: normalizeNullableTrimmedString(
    PATIENT_NAME_MAX_LENGTH,
    "Contato de emergência",
  ).optional(),
  emergencyContactPhone: optionalPhoneField.optional(),
});

/**
 * Strict e-SUS APS / CadSUS patient creation schema.
 */
export const createPatientSchema = patientBaseObjectSchema.strict().superRefine((data, ctx) => {
  const motherName = data.motherName ?? null;
  if (!data.motherNameUnknown && (motherName === null || motherName.length < 2)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["motherName"],
      message: "Nome da mãe é obrigatório (ou marque como desconhecido).",
    });
  }

  if (isMinorBirthDate(data.birthDate)) {
    const guardianName = data.guardianName ?? null;
    if (guardianName === null || guardianName.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianName"],
        message: "Nome do responsável legal é obrigatório para menores de 18 anos.",
      });
    }

    const guardianRelationship = data.guardianRelationship ?? null;
    if (guardianRelationship === null || guardianRelationship.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianRelationship"],
        message: "Vínculo do responsável legal é obrigatório para menores de 18 anos.",
      });
    }
  }
});

export type CreatePatientInput = z.input<typeof createPatientSchema>;
export type ParsedCreatePatientInput = z.output<typeof createPatientSchema>;

/**
 * Strict partial schema for PATCH patient updates.
 */
export const updatePatientSchema = z
  .object({
    cpf: optionalCpfField.optional(),
    cns: optionalCnsField.optional(),
    fullName: z
      .string()
      .trim()
      .min(2, { message: "Nome completo deve ter pelo menos 2 caracteres." })
      .max(PATIENT_NAME_MAX_LENGTH, {
        message: `Nome completo deve ter no máximo ${PATIENT_NAME_MAX_LENGTH} caracteres.`,
      })
      .optional(),
    socialName: normalizeNullableTrimmedString(PATIENT_NAME_MAX_LENGTH, "Nome social").optional(),
    birthDate: birthDateField.optional(),
    biologicalSex: z
      .enum(BIOLOGICAL_SEXES, {
        errorMap: () => ({ message: "Sexo biológico inválido." }),
      })
      .optional(),
    genderIdentity: normalizeNullableTrimmedString(30, "Identidade de gênero").optional(),
    raceColor: z
      .enum(RACE_COLORS, {
        errorMap: () => ({ message: "Raça/cor inválida." }),
      })
      .optional(),
    motherName: normalizeNullableTrimmedString(PATIENT_NAME_MAX_LENGTH, "Nome da mãe").optional(),
    motherNameUnknown: z.boolean().optional(),
    nationalityCode: nationalityCodeField.optional(),
    maritalStatus: normalizeNullableTrimmedString(20, "Estado civil").optional(),
    occupation: normalizeNullableTrimmedString(120, "Ocupação").optional(),
    phone: requiredPhoneField.optional(),
    phoneIsWhatsapp: z.boolean().optional(),
    email: optionalEmailField.optional(),
    addressCep: optionalCepField.optional(),
    addressStreet: normalizeNullableTrimmedString(200, "Logradouro").optional(),
    addressNumber: normalizeNullableTrimmedString(20, "Número").optional(),
    addressComplement: normalizeNullableTrimmedString(120, "Complemento").optional(),
    addressNeighborhood: normalizeNullableTrimmedString(120, "Bairro").optional(),
    addressCity: normalizeNullableTrimmedString(120, "Município").optional(),
    addressIbgeCode: optionalIbgeCodeField.optional(),
    addressUf: optionalUfField.optional(),
    guardianName: normalizeNullableTrimmedString(
      PATIENT_NAME_MAX_LENGTH,
      "Nome do responsável",
    ).optional(),
    guardianCpf: optionalGuardianCpfField.optional(),
    guardianRelationship: normalizeNullableTrimmedString(30, "Vínculo do responsável").optional(),
    emergencyContactName: normalizeNullableTrimmedString(
      PATIENT_NAME_MAX_LENGTH,
      "Contato de emergência",
    ).optional(),
    emergencyContactPhone: optionalPhoneField.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Informe ao menos um campo para atualização.",
  });

export type UpdatePatientInput = z.input<typeof updatePatientSchema>;
export type ParsedUpdatePatientInput = z.output<typeof updatePatientSchema>;

const booleanQueryParamSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((value) => value === true || value === "true" || value === "1");

/**
 * Query parameters schema for GET /api/v1/patients search.
 */
export const searchPatientsQuerySchema = z
  .object({
    q: z
      .string()
      .trim()
      .max(PATIENT_SEARCH_MAX_LENGTH, {
        message: `Termo de busca deve ter no máximo ${PATIENT_SEARCH_MAX_LENGTH} caracteres.`,
      })
      .transform((value) => (value.length === 0 ? undefined : value))
      .optional(),
    cpf: z
      .string()
      .trim()
      .transform((value) => {
        const digits = stripNonDigits(value);
        return digits.length === 0 ? undefined : digits;
      })
      .refine((value) => value === undefined || value.length === 11, {
        message: "CPF para busca deve conter 11 dígitos.",
      })
      .optional(),
    cns: z
      .string()
      .trim()
      .transform((value) => {
        const digits = stripNonDigits(value);
        return digits.length === 0 ? undefined : digits;
      })
      .refine((value) => value === undefined || value.length === 15, {
        message: "CNS para busca deve conter 15 dígitos.",
      })
      .optional(),
    phone: z
      .string()
      .trim()
      .transform((value) => {
        const digits = stripNonDigits(value);
        return digits.length === 0 ? undefined : digits;
      })
      .refine((value) => value === undefined || (value.length >= 4 && value.length <= 13), {
        message: "Telefone para busca inválido.",
      })
      .optional(),
    includeInactive: booleanQueryParamSchema.optional().default(false),
    limit: z.coerce
      .number()
      .int({ message: "Limite deve ser um número inteiro." })
      .min(1, { message: "Limite mínimo é 1." })
      .max(50, { message: "Limite máximo é 50." })
      .default(20),
    offset: z.coerce
      .number()
      .int({ message: "Deslocamento deve ser um número inteiro." })
      .min(0, { message: "Deslocamento não pode ser negativo." })
      .default(0),
  })
  .strict();

export type SearchPatientsQueryInput = z.input<typeof searchPatientsQuerySchema>;
export type ParsedSearchPatientsQuery = z.output<typeof searchPatientsQuerySchema>;

export const patientIdParamSchema = z
  .string()
  .uuid({ message: "Identificador de paciente inválido." });
