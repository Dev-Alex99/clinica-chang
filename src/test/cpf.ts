/** A valid 11-digit CPF (correct check digits) built from a 9-digit numeric seed. */
export function buildValidCpf(nineDigitSeed: number): string {
  const digits = String(nineDigitSeed).padStart(9, "0").slice(-9).split("").map(Number);
  for (const length of [9, 10]) {
    const sum = digits
      .slice(0, length)
      .reduce((acc, digit, index) => acc + digit * (length + 1 - index), 0);
    const remainder = (sum * 10) % 11;
    digits.push(remainder === 10 ? 0 : remainder);
  }
  return digits.join("");
}
