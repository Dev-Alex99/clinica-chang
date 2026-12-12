import { stripNonDigits } from "@/lib/validators/br";

/** A partial CPF searches by prefix from this many digits on; fewer would match too many patients. */
export const CPF_PREFIX_MIN_DIGITS = 6;

const CPF_LENGTH = 11;

/**
 * The CPF prefix a free-text search term stands for, or `null` when the term does not carry
 * between {@link CPF_PREFIX_MIN_DIGITS} and 11 digits.
 */
export function cpfPrefixOf(term: string): string | null {
  const digits = stripNonDigits(term);
  return digits.length >= CPF_PREFIX_MIN_DIGITS && digits.length <= CPF_LENGTH ? digits : null;
}

/**
 * True when the term looks like the start of a CPF (only digits, dots, dashes and spaces) but is
 * still too short to search by: reception is told to type more digits instead of "not found".
 */
export function isTooShortCpfTerm(term: string): boolean {
  const trimmed = term.trim();
  if (!/^[\d.\-\s]+$/.test(trimmed)) return false;
  const digitCount = stripNonDigits(trimmed).length;
  return digitCount > 0 && digitCount < CPF_PREFIX_MIN_DIGITS;
}
