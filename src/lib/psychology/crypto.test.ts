import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeSha256Hex,
  decryptPsychologyPayload,
  encryptPsychologyPayload,
  PsychologyCryptoError,
} from "./crypto";

describe("psychology AES-256-GCM crypto", () => {
  const originalKey = process.env.PSYCHOLOGY_ENCRYPTION_KEY;
  const originalKeyId = process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;
    } else {
      process.env.PSYCHOLOGY_ENCRYPTION_KEY = originalKey;
    }

    if (originalKeyId === undefined) {
      delete process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID;
    } else {
      process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID = originalKeyId;
    }

    if (originalNodeEnv === undefined) {
      delete (process.env as Record<string, string | undefined>).NODE_ENV;
    } else {
      (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    }
  });

  it("encrypts and decrypts UTF-8 clinical psychology payloads accurately (round-trip)", () => {
    delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;

    const sensitivePayload = JSON.stringify({
      schemaVersion: 1,
      sessionNumber: 4,
      demandOrComplaint: "Ansiedade generalizada e insônia recorrente há 3 meses.",
      sessionEvolution:
        "Paciente relatou conflito familiar significativo e dificuldade de regulação emocional.",
      therapeuticPlan: "Psicoterapia cognitivo-comportamental semanal com registro de pensamentos.",
      interventions: "Reestruturação cognitiva e respiração diafragmática.",
      riskAssessment: "Sem ideação suicida ou autoagressão.",
      nextSessionFocus: "Explorar gatilhos ocupacionais.",
    });

    const encrypted = encryptPsychologyPayload(sensitivePayload);

    expect(encrypted.iv).toBeInstanceOf(Buffer);
    expect(encrypted.iv.length).toBe(12);
    expect(encrypted.authTag).toBeInstanceOf(Buffer);
    expect(encrypted.authTag.length).toBe(16);
    expect(encrypted.ciphertext).toBeInstanceOf(Buffer);
    expect(encrypted.ciphertext.length).toBeGreaterThan(0);
    expect(encrypted.keyId).toBe("dev-local-v1");

    const decrypted = decryptPsychologyPayload(encrypted);
    expect(decrypted).toBe(sensitivePayload);
  });

  it("generates unique IVs and distinct ciphertexts for identical plaintexts", () => {
    delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;

    const plaintext = "Nota sigilosa de psicoterapia — sessão 1.";
    const first = encryptPsychologyPayload(plaintext);
    const second = encryptPsychologyPayload(plaintext);

    expect(first.iv.equals(second.iv)).toBe(false);
    expect(first.ciphertext.equals(second.ciphertext)).toBe(false);
    expect(first.authTag.equals(second.authTag)).toBe(false);

    expect(decryptPsychologyPayload(first)).toBe(plaintext);
    expect(decryptPsychologyPayload(second)).toBe(plaintext);
  });

  it("does not leak plaintext substrings inside ciphertext", () => {
    delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;

    const secretMarker = "CONFIDENCIAL_TRAUMA_INFANCIA_998877";
    const plaintext = `Sessão clínica contendo ${secretMarker} e detalhes íntimos.`;
    const encrypted = encryptPsychologyPayload(plaintext);

    expect(encrypted.ciphertext.toString("utf8")).not.toContain(secretMarker);
    expect(encrypted.ciphertext.toString("latin1")).not.toContain(secretMarker);
    expect(encrypted.ciphertext.toString("hex")).not.toContain(
      Buffer.from(secretMarker, "utf8").toString("hex"),
    );
  });

  it("detects tampering on ciphertext, authTag, and IV via GCM authentication failure", () => {
    delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;

    const encrypted = encryptPsychologyPayload("Registro protegido por AES-256-GCM.");

    const tamperedCiphertext = Buffer.from(encrypted.ciphertext);
    const firstCipherByte = tamperedCiphertext[0];
    if (firstCipherByte === undefined) {
      throw new Error("Expected non-empty ciphertext");
    }
    tamperedCiphertext[0] = firstCipherByte ^ 0x01;

    expect(() =>
      decryptPsychologyPayload({
        ...encrypted,
        ciphertext: tamperedCiphertext,
      }),
    ).toThrow(PsychologyCryptoError);

    const tamperedTag = Buffer.from(encrypted.authTag);
    const firstTagByte = tamperedTag[0];
    if (firstTagByte === undefined) {
      throw new Error("Expected non-empty authTag");
    }
    tamperedTag[0] = firstTagByte ^ 0x80;

    expect(() =>
      decryptPsychologyPayload({
        ...encrypted,
        authTag: tamperedTag,
      }),
    ).toThrow(PsychologyCryptoError);

    const tamperedIv = Buffer.from(encrypted.iv);
    const firstIvByte = tamperedIv[0];
    if (firstIvByte === undefined) {
      throw new Error("Expected non-empty IV");
    }
    tamperedIv[0] = firstIvByte ^ 0x04;

    expect(() =>
      decryptPsychologyPayload({
        ...encrypted,
        iv: tamperedIv,
      }),
    ).toThrow(PsychologyCryptoError);
  });

  it("supports 64-character hex and 32-byte base64 PSYCHOLOGY_ENCRYPTION_KEY env values", () => {
    const rawKey = randomBytes(32);

    process.env.PSYCHOLOGY_ENCRYPTION_KEY = rawKey.toString("hex");
    process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID = "kms-key-hex-1";
    const encryptedHex = encryptPsychologyPayload("Payload com chave hex");
    expect(encryptedHex.keyId).toBe("kms-key-hex-1");
    expect(decryptPsychologyPayload(encryptedHex)).toBe("Payload com chave hex");

    process.env.PSYCHOLOGY_ENCRYPTION_KEY = rawKey.toString("base64");
    process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID = "kms-key-b64-1";
    const encryptedB64 = encryptPsychologyPayload("Payload com chave base64");
    expect(encryptedB64.keyId).toBe("kms-key-b64-1");
    expect(decryptPsychologyPayload(encryptedB64)).toBe("Payload com chave base64");
    // Same underlying 32-byte key can decrypt the hex-encrypted envelope
    expect(decryptPsychologyPayload(encryptedHex)).toBe("Payload com chave hex");
  });

  it("fails closed in production when PSYCHOLOGY_ENCRYPTION_KEY is missing", () => {
    delete process.env.PSYCHOLOGY_ENCRYPTION_KEY;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";

    expect(() => encryptPsychologyPayload("Must fail closed in production")).toThrowError(
      PsychologyCryptoError,
    );
  });

  it("rejects malformed PSYCHOLOGY_ENCRYPTION_KEY values", () => {
    process.env.PSYCHOLOGY_ENCRYPTION_KEY = "too-short-key";

    expect(() => encryptPsychologyPayload("Invalid key")).toThrowError(PsychologyCryptoError);
  });

  it("computes deterministic 64-char SHA-256 hex hashes", () => {
    const hashA = computeSha256Hex("conteudo-clinico");
    const hashB = computeSha256Hex("conteudo-clinico");
    const hashC = computeSha256Hex("conteudo-clinico-alterado");

    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
  });

  it("decrypts data written with a retired key listed in PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS", () => {
    const oldKey = randomBytes(32).toString("hex");
    process.env.PSYCHOLOGY_ENCRYPTION_KEY = oldKey;
    process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID = "key-old";
    const encrypted = encryptPsychologyPayload("sessao");

    process.env.PSYCHOLOGY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    process.env.PSYCHOLOGY_ENCRYPTION_KEY_ID = "key-new";
    process.env.PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS = `key-old:${oldKey}`;

    expect(decryptPsychologyPayload(encrypted)).toBe("sessao");
    expect(encryptPsychologyPayload("sessao").keyId).toBe("key-new");
    delete process.env.PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS;
  });
});
