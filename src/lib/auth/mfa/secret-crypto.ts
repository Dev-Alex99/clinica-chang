import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm" as const;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
/** First byte of every stored envelope, so the format can evolve (for example, key rotation). */
const ENVELOPE_VERSION = 1;
const HEADER_BYTES = 1 + IV_BYTES + AUTH_TAG_BYTES;
const DEV_KEY_DERIVATION_SEED = "clinica-chang:dev-only:mfa-totp-secret-aes-256-gcm:v1";

/** Never carries key material or plaintext in its message. */
export class MfaSecretCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MfaSecretCryptoError";
  }
}

function parseKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const decoded = Buffer.from(trimmed.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (decoded.length === KEY_BYTES) {
    return decoded;
  }
  throw new MfaSecretCryptoError(
    "MFA_ENCRYPTION_KEY must be a 32-byte key encoded as 64-char hex or base64.",
  );
}

function resolveKey(): Buffer {
  const rawKey = process.env.MFA_ENCRYPTION_KEY;
  if (rawKey !== undefined && rawKey.trim().length > 0) {
    return parseKey(rawKey);
  }
  if (process.env.NODE_ENV === "production") {
    throw new MfaSecretCryptoError("MFA_ENCRYPTION_KEY is required in production.");
  }
  // Deterministic development/test fallback (never allowed in production).
  return createHash("sha256").update(DEV_KEY_DERIVATION_SEED, "utf8").digest();
}

/** Throws `MfaSecretCryptoError` if the key is missing (production) or malformed. */
export function assertMfaEncryptionKey(): void {
  resolveKey();
}

/** Seals a TOTP secret as `version | iv | tag | ciphertext` for `users.mfa_secret_enc`. */
export function encryptMfaSecret(secret: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, resolveKey(), iv, { authTagLength: AUTH_TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([Buffer.from([ENVELOPE_VERSION]), iv, cipher.getAuthTag(), ciphertext]);
}

/** Opens an envelope from `encryptMfaSecret`; fails closed if it was tampered with. */
export function decryptMfaSecret(envelope: Buffer): Buffer {
  if (envelope.length <= HEADER_BYTES || envelope[0] !== ENVELOPE_VERSION) {
    throw new MfaSecretCryptoError("Unsupported MFA secret envelope.");
  }
  const iv = envelope.subarray(1, 1 + IV_BYTES);
  const authTag = envelope.subarray(1 + IV_BYTES, HEADER_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, resolveKey(), iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(envelope.subarray(HEADER_BYTES)), decipher.final()]);
  } catch {
    throw new MfaSecretCryptoError("Failed to authenticate and decrypt the MFA secret.");
  }
}
