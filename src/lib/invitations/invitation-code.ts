import { createHash, randomInt } from "node:crypto";

/**
 * Invitation codes (spec 02, ticket 14): ten characters from an alphabet without look-alikes
 * (no 0/O, 1/I/L), about 49 bits of entropy. The admin reads it out or copies it to the professional;
 * only its SHA-256 is stored.
 */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const INVITATION_CODE_LENGTH = 10;
/** An invitation can be accepted for 72 hours. */
export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;

/** A fresh code, shown once as `XXXXX-XXXXX`. */
export function generateInvitationCode(): string {
  const characters = Array.from({ length: INVITATION_CODE_LENGTH }, () =>
    CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length)),
  );
  const half = INVITATION_CODE_LENGTH / 2;
  return `${characters.slice(0, half).join("")}-${characters.slice(half).join("")}`;
}

/** The code as typed, without spaces or hyphens and in upper case. */
export function normalizeInvitationCode(typed: string): string {
  return typed.replace(/[\s-]/g, "").toUpperCase();
}

/** SHA-256 (64 hex characters) of the normalised code, the only form stored. */
export function hashInvitationCode(code: string): string {
  return createHash("sha256").update(normalizeInvitationCode(code)).digest("hex");
}
