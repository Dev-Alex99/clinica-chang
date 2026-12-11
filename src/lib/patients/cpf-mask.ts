/**
 * The CPF as lists show it (LGPD minimization): only the middle six digits, `***.456.789-**`.
 * Anything that is not eleven digits shows as `—`.
 */
export function maskCpf(raw: string | null): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length !== 11) {
    return "—";
  }
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}
