import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * OWASP-aligned scrypt parameters:
 * N = 2^14 (16384), r = 8, p = 1, 16-byte random salt, 64-byte derived key.
 * Memory usage: 128 * N * r = 16 MiB (fits comfortably under maxmem = 64 MiB).
 */
const SCRYPT_ALGORITHM = "scrypt";
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const SCRYPT_KEY_LENGTH = 64;
const SALT_BYTE_LENGTH = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const MIN_COST = 1_024;
const MAX_COST = 131_072;
const MIN_BLOCK_SIZE = 1;
const MAX_BLOCK_SIZE = 32;
const MIN_PARALLELIZATION = 1;
const MAX_PARALLELIZATION = 16;
const HEX_REGEX = /^[0-9a-f]+$/i;

interface ScryptParams {
  readonly cost: number;
  readonly blockSize: number;
  readonly parallelization: number;
  readonly salt: Buffer;
  readonly derivedKey: Buffer;
}

function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

function parseStoredHash(storedHash: string): ScryptParams | null {
  const parts = storedHash.split("$");
  if (parts.length !== 4) {
    return null;
  }

  const [algorithm, paramsSegment, saltHex, keyHex] = parts;
  if (
    algorithm !== SCRYPT_ALGORITHM ||
    paramsSegment === undefined ||
    saltHex === undefined ||
    keyHex === undefined
  ) {
    return null;
  }

  if (
    saltHex.length < 16 ||
    saltHex.length % 2 !== 0 ||
    keyHex.length < 32 ||
    keyHex.length % 2 !== 0 ||
    !HEX_REGEX.test(saltHex) ||
    !HEX_REGEX.test(keyHex)
  ) {
    return null;
  }

  const paramMatch = /^N=(\d+),r=(\d+),p=(\d+)$/.exec(paramsSegment);
  if (paramMatch === null) {
    return null;
  }

  const cost = Number(paramMatch[1]);
  const blockSize = Number(paramMatch[2]);
  const parallelization = Number(paramMatch[3]);

  if (
    !isPowerOfTwo(cost) ||
    cost < MIN_COST ||
    cost > MAX_COST ||
    !Number.isInteger(blockSize) ||
    blockSize < MIN_BLOCK_SIZE ||
    blockSize > MAX_BLOCK_SIZE ||
    !Number.isInteger(parallelization) ||
    parallelization < MIN_PARALLELIZATION ||
    parallelization > MAX_PARALLELIZATION
  ) {
    return null;
  }

  return {
    cost,
    blockSize,
    parallelization,
    salt: Buffer.from(saltHex, "hex"),
    derivedKey: Buffer.from(keyHex, "hex"),
  };
}

/**
 * Hashes a plaintext password using Node's built-in crypto.scrypt with a unique
 * 16-byte random salt and OWASP-compliant parameters.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  if (plainPassword.length === 0) {
    throw new Error("Password must not be empty");
  }

  const salt = randomBytes(SALT_BYTE_LENGTH);
  const derivedKey = await deriveKey(plainPassword, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
    maxmem: SCRYPT_MAXMEM,
  });

  return `${SCRYPT_ALGORITHM}$N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELIZATION}$${salt.toString("hex")}$${derivedKey.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash using a
 * constant-time comparison (crypto.timingSafeEqual).
 */
export async function verifyPassword(
  plainPassword: string,
  storedHash: string,
): Promise<boolean> {
  if (plainPassword.length === 0 || storedHash.length === 0) {
    return false;
  }

  const parsed = parseStoredHash(storedHash);
  if (parsed === null) {
    return false;
  }

  const candidateKey = await deriveKey(
    plainPassword,
    parsed.salt,
    parsed.derivedKey.length,
    {
      N: parsed.cost,
      r: parsed.blockSize,
      p: parsed.parallelization,
      maxmem: SCRYPT_MAXMEM,
    },
  );

  if (candidateKey.length !== parsed.derivedKey.length) {
    return false;
  }

  return timingSafeEqual(candidateKey, parsed.derivedKey);
}
