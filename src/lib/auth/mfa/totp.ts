import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** RFC 6238 parameters understood by every common authenticator app. */
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Steps accepted on each side of the current one, to absorb clock drift. */
const TOTP_DRIFT_STEPS = 1;
const TOTP_SECRET_BYTES = 20;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A fresh 160-bit shared secret, the size RFC 4226 recommends for HMAC-SHA1. */
export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

/** RFC 4648 base32 without padding, the format authenticator apps expect. */
export function encodeBase32(data: Buffer): string {
  let output = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of data) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET.charAt((buffer >>> (bits - 5)) & 31);
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) {
    output += BASE32_ALPHABET.charAt((buffer << (5 - bits)) & 31);
  }
  return output;
}

/** Decodes base32, ignoring case, whitespace and `=` padding. */
export function decodeBase32(encoded: string): Buffer {
  const normalized = encoded.toUpperCase().replace(/[\s=]/g, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of normalized) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value === -1) {
      throw new RangeError("Invalid base32 character.");
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: number, digits: number): string {
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(counterBytes).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The step number (`floor(t / 30)`) that contains `unixSeconds`. */
export function totpStepAt(unixSeconds: number): number {
  return Math.floor(unixSeconds / TOTP_PERIOD_SECONDS);
}

/** The TOTP code valid during the step that contains `unixSeconds`. */
export function totpCodeAt(
  secret: Buffer,
  unixSeconds: number,
  digits: number = TOTP_DIGITS,
): string {
  return hotp(secret, totpStepAt(unixSeconds), digits);
}

/**
 * Returns the step whose code equals `code` (current step ± 1), or `null`.
 * Callers persist the returned step so the same code cannot be replayed.
 */
export function matchTotpStep(secret: Buffer, code: string, unixSeconds: number): number | null {
  const normalized = code.replace(/\s/g, "");
  if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(normalized)) {
    return null;
  }

  const candidate = Buffer.from(normalized, "utf8");
  const currentStep = totpStepAt(unixSeconds);
  let matched: number | null = null;
  // Every step in the window is compared, so timing does not reveal which one matched.
  for (let offset = -TOTP_DRIFT_STEPS; offset <= TOTP_DRIFT_STEPS; offset += 1) {
    const step = currentStep + offset;
    const expected = Buffer.from(hotp(secret, step, TOTP_DIGITS), "utf8");
    if (timingSafeEqual(expected, candidate) && matched === null) {
      matched = step;
    }
  }
  return matched;
}

/** `otpauth://` URI encoded in the enrollment QR code (Key Uri Format). */
export function buildOtpauthUri(input: {
  readonly secret: Buffer;
  readonly issuer: string;
  readonly accountName: string;
}): string {
  const issuer = encodeURIComponent(input.issuer);
  const label = `${issuer}:${encodeURIComponent(input.accountName)}`;
  return `otpauth://totp/${label}?secret=${encodeBase32(input.secret)}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}
