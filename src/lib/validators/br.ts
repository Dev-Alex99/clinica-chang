import { z } from "zod";

const NON_DIGIT_REGEX = /\D/g;
const ALL_SAME_DIGIT_REGEX = /^(\d)\1+$/;

/**
 * Removes all non-numeric characters from a Brazilian document string.
 */
export function stripNonDigits(value: string): string {
  return value.replace(NON_DIGIT_REGEX, "");
}

function digitAt(digits: string, index: number): number {
  return digits.charCodeAt(index) - 48;
}

/**
 * Validates a Brazilian CPF (Cadastro de Pessoas Físicas) using the official
 * Mod-11 check digit algorithm. Accepts formatted or digits-only input.
 */
export function isValidCpf(raw: string): boolean {
  const digits = stripNonDigits(raw);

  if (digits.length !== 11 || ALL_SAME_DIGIT_REGEX.test(digits)) {
    return false;
  }

  let firstSum = 0;
  for (let i = 0; i < 9; i += 1) {
    firstSum += digitAt(digits, i) * (10 - i);
  }
  const firstRemainder = (firstSum * 10) % 11;
  const expectedFirstCheckDigit = firstRemainder === 10 ? 0 : firstRemainder;

  if (digitAt(digits, 9) !== expectedFirstCheckDigit) {
    return false;
  }

  let secondSum = 0;
  for (let i = 0; i < 10; i += 1) {
    secondSum += digitAt(digits, i) * (11 - i);
  }
  const secondRemainder = (secondSum * 10) % 11;
  const expectedSecondCheckDigit = secondRemainder === 10 ? 0 : secondRemainder;

  return digitAt(digits, 10) === expectedSecondCheckDigit;
}

/**
 * Formats an 11-digit CPF as 000.000.000-00.
 * Returns the original input unchanged if it does not contain 11 digits.
 */
export function formatCpf(raw: string): string {
  const digits = stripNonDigits(raw);
  if (digits.length !== 11) {
    return raw;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

/**
 * Validates a Brazilian CNS (Cartão Nacional de Saúde / Cartão SUS) using the
 * official DATASUS / CadSUS algorithm for both definitive (starts with 1 or 2)
 * and provisional (starts with 7, 8, or 9) 15-digit numbers.
 */
export function isValidCns(raw: string): boolean {
  const digits = stripNonDigits(raw);

  if (digits.length !== 15) {
    return false;
  }

  const firstDigit = digits.charAt(0);

  if (firstDigit === "1" || firstDigit === "2") {
    const pis = digits.slice(0, 11);
    let sum = 0;
    for (let i = 0; i < 11; i += 1) {
      sum += digitAt(pis, i) * (15 - i);
    }

    const remainder = sum % 11;
    let dv = 11 - remainder;
    if (dv === 11) {
      dv = 0;
    }

    if (dv === 10) {
      const adjustedRemainder = (sum + 2) % 11;
      const adjustedDv = 11 - adjustedRemainder;
      return digits === `${pis}001${adjustedDv}`;
    }

    return digits === `${pis}000${dv}`;
  }

  if (firstDigit === "7" || firstDigit === "8" || firstDigit === "9") {
    let sum = 0;
    for (let i = 0; i < 15; i += 1) {
      sum += digitAt(digits, i) * (15 - i);
    }
    return sum % 11 === 0;
  }

  return false;
}

/**
 * Formats a 15-digit CNS as 000 0000 0000 0000.
 * Returns the original input unchanged if it does not contain 15 digits.
 */
export function formatCns(raw: string): string {
  const digits = stripNonDigits(raw);
  if (digits.length !== 15) {
    return raw;
  }
  return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7, 11)} ${digits.slice(11, 15)}`;
}

const CNPJ_FIRST_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const CNPJ_SECOND_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

function cnpjCheckDigit(digits: string, weights: readonly number[]): number {
  const sum = weights.reduce((total, weight, index) => total + digitAt(digits, index) * weight, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/**
 * Validates a Brazilian CNPJ (Cadastro Nacional da Pessoa Jurídica) with the official Mod-11
 * check digits. Accepts formatted or digits-only input.
 */
export function isValidCnpj(raw: string): boolean {
  const digits = stripNonDigits(raw);
  if (digits.length !== 14 || ALL_SAME_DIGIT_REGEX.test(digits)) {
    return false;
  }
  return (
    digitAt(digits, 12) === cnpjCheckDigit(digits, CNPJ_FIRST_WEIGHTS) &&
    digitAt(digits, 13) === cnpjCheckDigit(digits, CNPJ_SECOND_WEIGHTS)
  );
}

/**
 * Formats a 14-digit CNPJ as 00.000.000/0000-00.
 * Returns the original input unchanged if it does not contain 14 digits.
 */
export function formatCnpj(raw: string): string {
  const digits = stripNonDigits(raw);
  if (digits.length !== 14) {
    return raw;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

export const cpfSchema = z
  .string()
  .transform(stripNonDigits)
  .refine(isValidCpf, { message: "CPF inválido" })
  .brand<"Cpf">();

export type Cpf = z.infer<typeof cpfSchema>;

export const cnsSchema = z
  .string()
  .transform(stripNonDigits)
  .refine(isValidCns, { message: "CNS inválido" })
  .brand<"Cns">();

export type Cns = z.infer<typeof cnsSchema>;
