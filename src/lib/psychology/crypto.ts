import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const AES_GCM_ALGORITHM = "aes-256-gcm" as const;
const AES_256_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_AUTH_TAG_BYTES = 16;

const DEV_KEY_ID = "dev-local-v1";
const DEFAULT_ENV_KEY_ID = "env-v1";
const DEV_KEY_DERIVATION_SEED = "clinica-chang:dev-only:psychology-aes-256-gcm:v1";

export type PsychologyCryptoErrorCode =
  | "MISSING_ENCRYPTION_KEY"
  | "INVALID_ENCRYPTION_KEY"
  | "INVALID_CIPHERTEXT_ENVELOPE"
  | "DECRYPTION_FAILED";

/**
 * Typed cryptographic error for psychology record encryption/decryption failures.
 * Never embeds plaintext or key material in error messages.
 */
export class PsychologyCryptoError extends Error {
  public readonly code: PsychologyCryptoErrorCode;
  public readonly keyId: string | undefined;

  constructor(code: PsychologyCryptoErrorCode, message: string, keyId?: string) {
    super(message);
    this.name = "PsychologyCryptoError";
    this.code = code;
    this.keyId = keyId;
  }
}

export interface EncryptedPsychologyPayload {
  readonly ciphertext: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly keyId: string;
}

export interface DecryptPsychologyInput {
  readonly ciphertext: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly keyId?: string;
}

interface ResolvedEncryptionKey {
  readonly key: Buffer;
  readonly keyId: string;
}

function configuredEnvKeyId(): string | undefined {
  const configured = process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID?.trim();
  return configured !== undefined && configured.length > 0 ? configured : undefined;
}

function parseEncryptionKeyMaterial(rawKey: string, keyId?: string): Buffer {
  const trimmed = rawKey.trim();

  // 64 hex characters -> 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  // Base64 (standard or URL-safe) decoding to exactly 32 bytes
  const normalizedBase64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = Buffer.from(normalizedBase64, "base64");
  if (decoded.length === AES_256_KEY_BYTES) {
    const reencoded = decoded.toString("base64").replace(/=+$/, "");
    const candidate = normalizedBase64.replace(/=+$/, "");
    if (reencoded === candidate) {
      return decoded;
    }
  }

  throw new PsychologyCryptoError(
    "INVALID_ENCRYPTION_KEY",
    "PSYCHOLOGY_ENCRYPTION_KEY must be a 32-byte key encoded as 64-char hex or base64.",
    keyId,
  );
}

function resolvePsychologyEncryptionKey(): ResolvedEncryptionKey {
  const rawEnvKey = process.env.PSYCHOLOGY_ENCRYPTION_KEY;
  const configuredKeyId = configuredEnvKeyId();
  if (rawEnvKey !== undefined && rawEnvKey.trim().length > 0) {
    const keyId = configuredKeyId ?? DEFAULT_ENV_KEY_ID;
    const key = parseEncryptionKeyMaterial(rawEnvKey, keyId);
    return { key, keyId };
  }

  if (process.env.NODE_ENV === "production") {
    throw new PsychologyCryptoError(
      "MISSING_ENCRYPTION_KEY",
      "PSYCHOLOGY_ENCRYPTION_KEY is required in production.",
      configuredKeyId,
    );
  }

  // Deterministic development/test fallback (never allowed in production).
  const devKey = createHash("sha256").update(DEV_KEY_DERIVATION_SEED, "utf8").digest();
  return { key: devKey, keyId: DEV_KEY_ID };
}

/**
 * Retired keys kept for decryption only, as `keyId:key` pairs separated by commas in
 * `PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS`. New data always uses the current key.
 */
function resolveDecryptionKey(keyId: string | undefined): ResolvedEncryptionKey {
  const current = resolvePsychologyEncryptionKey();
  if (keyId === undefined || keyId === current.keyId) {
    return current;
  }

  const entries = process.env.PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS?.split(",") ?? [];
  for (const entry of entries) {
    const separator = entry.indexOf(":");
    if (separator > 0 && entry.slice(0, separator).trim() === keyId) {
      return { key: parseEncryptionKeyMaterial(entry.slice(separator + 1), keyId), keyId };
    }
  }

  // The key id may have been renamed without rotating the key; GCM authentication decides.
  return { key: current.key, keyId };
}

/** Throws `PsychologyCryptoError` if the encryption key is missing or malformed. */
export function assertPsychologyEncryptionKey(): void {
  resolvePsychologyEncryptionKey();
}

const HEALTH_CHECK_SAMPLE = "curadesk-psychology-crypto-health-check";

export interface PsychologyCryptoHealth {
  readonly ok: boolean;
  readonly keyId: string | null;
  readonly errorCode: PsychologyCryptoErrorCode | null;
}

/**
 * Verifies that the current psychology encryption key can encrypt and decrypt a fixed sample.
 * Never throws and never exposes key material; used by `/api/health`.
 */
export function checkPsychologyEncryptionHealth(): PsychologyCryptoHealth {
  try {
    const encrypted = encryptPsychologyPayload(HEALTH_CHECK_SAMPLE);
    const decrypted = decryptPsychologyPayload(encrypted);
    if (decrypted !== HEALTH_CHECK_SAMPLE) {
      return { ok: false, keyId: encrypted.keyId, errorCode: "DECRYPTION_FAILED" };
    }
    return { ok: true, keyId: encrypted.keyId, errorCode: null };
  } catch (error: unknown) {
    if (error instanceof PsychologyCryptoError) {
      return { ok: false, keyId: error.keyId ?? null, errorCode: error.code };
    }
    return { ok: false, keyId: null, errorCode: null };
  }
}

/**
 * Computes a 64-character lowercase SHA-256 hex digest for CFM/CFP record integrity sealing.
 */
export function computeSha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Encrypts confidential psychology plaintext using AES-256-GCM with a fresh
 * 96-bit (12-byte) random IV and 128-bit (16-byte) authentication tag.
 */
export function encryptPsychologyPayload(plaintext: string): EncryptedPsychologyPayload {
  const { key, keyId } = resolvePsychologyEncryptionKey();
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv(AES_GCM_ALGORITHM, key, iv, {
    authTagLength: GCM_AUTH_TAG_BYTES,
  });

  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext,
    iv,
    authTag,
    keyId,
  };
}

/**
 * Decrypts and authenticates an AES-256-GCM encrypted psychology payload.
 * Fails closed with `PsychologyCryptoError` if IV, auth tag, or ciphertext was tampered with.
 */
export function decryptPsychologyPayload(payload: DecryptPsychologyInput): string {
  if (payload.iv.length !== GCM_IV_BYTES) {
    throw new PsychologyCryptoError(
      "INVALID_CIPHERTEXT_ENVELOPE",
      "Invalid AES-256-GCM IV length.",
      payload.keyId,
    );
  }

  if (payload.authTag.length !== GCM_AUTH_TAG_BYTES) {
    throw new PsychologyCryptoError(
      "INVALID_CIPHERTEXT_ENVELOPE",
      "Invalid AES-256-GCM authentication tag length.",
      payload.keyId,
    );
  }

  const resolved = resolveDecryptionKey(payload.keyId);

  try {
    const decipher = createDecipheriv(AES_GCM_ALGORITHM, resolved.key, payload.iv, {
      authTagLength: GCM_AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(payload.authTag);

    const decrypted = Buffer.concat([decipher.update(payload.ciphertext), decipher.final()]);

    return decrypted.toString("utf8");
  } catch (error: unknown) {
    if (error instanceof PsychologyCryptoError) {
      throw error;
    }
    throw new PsychologyCryptoError(
      "DECRYPTION_FAILED",
      "Failed to authenticate and decrypt psychology payload.",
      resolved.keyId,
    );
  }
}
