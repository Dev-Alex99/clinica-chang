import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { consentTerms, patients } from "@/db/schema";
import { CONSENT_SIGNER_ROLES } from "@/db/schema/enums";
import type { ConsentSignerRole } from "@/db/schema/enums";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { isMinorBirthDate } from "@/lib/patients/patient-schemas";
import { formatCpf, isValidCpf, stripNonDigits } from "@/lib/validators/br";
import {
  ConsentSignatureInvalidError,
  ConsentTermGoneError,
  ConsentTermNotFoundError,
  hashConsentToken,
  scopeOfConsentToken,
} from "./consent-service";
import { MAX_FAILED_SIGN_ATTEMPTS } from "./consent-term-status";

const MAX_SIGNATURE_PNG_BYTES = 300 * 1024; // 300 KB
const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

export type ConsentSignerIdentityFailure =
  | "MINOR_REQUIRES_GUARDIAN"
  | "GUARDIAN_NOT_REGISTERED"
  | "CPF_REQUIRED"
  | "CPF_MISMATCH";

const IDENTITY_FAILURE_MESSAGES: Readonly<Record<ConsentSignerIdentityFailure, string>> = {
  MINOR_REQUIRES_GUARDIAN:
    "Pacientes menores de 18 anos só podem assinar por meio do responsável legal.",
  GUARDIAN_NOT_REGISTERED:
    "Não há responsável legal registrado na ficha do paciente. Procure a equipe da clínica.",
  CPF_REQUIRED: "Informe o CPF de quem está assinando.",
  CPF_MISMATCH: "O CPF informado não confere com o cadastro da clínica.",
};

/** 422: the declared signer does not match the patient's record. Counts as a failed attempt. */
export class ConsentSignerIdentityError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code: `CONSENT_SIGNER_${ConsentSignerIdentityFailure}`;
  public readonly reason: ConsentSignerIdentityFailure;
  public readonly remainingAttempts: number;
  public readonly userMessagePtBr: string;

  constructor(reason: ConsentSignerIdentityFailure, remainingAttempts: number) {
    super(`Consent signer identity check failed (${reason})`);
    this.name = "ConsentSignerIdentityError";
    this.code = `CONSENT_SIGNER_${reason}`;
    this.reason = reason;
    this.remainingAttempts = remainingAttempts;
    const attemptsText =
      remainingAttempts === 1
        ? "Resta 1 tentativa."
        : `Restam ${String(remainingAttempts)} tentativas.`;
    this.userMessagePtBr = `${IDENTITY_FAILURE_MESSAGES[reason]} ${attemptsText}`;
  }
}

const optionalSignerCpfSchema = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? null : value))
  .refine((value) => value === null || isValidCpf(value), {
    message: "CPF inválido. Verifique os dígitos informados.",
  })
  .transform((value) => (value === null ? null : formatCpf(stripNonDigits(value))))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const signPublicConsentSchema = z.object({
  signerName: z
    .string()
    .trim()
    .min(2, "Informe o nome completo de quem está assinando.")
    .max(160, "Nome do assinante muito longo."),
  signerRole: z.enum(CONSENT_SIGNER_ROLES, {
    errorMap: () => ({ message: "Informe quem está assinando o termo." }),
  }),
  signerCpf: optionalSignerCpfSchema,
  signatureDataUrl: z
    .string()
    .trim()
    .min(PNG_DATA_URL_PREFIX.length + 1, "Desenhe sua assinatura antes de confirmar.")
    .max(400_000, "Assinatura muito grande. Limpe o quadro e assine novamente."),
  accepted: z.literal(true, {
    errorMap: () => ({
      message: "É obrigatório confirmar a leitura e o aceite do termo para assinar.",
    }),
  }),
});

export type SignPublicConsentInput = z.input<typeof signPublicConsentSchema>;

export interface SignedConsentResult {
  readonly id: string;
  readonly status: "SIGNED";
  readonly signedAt: Date;
  readonly contentHash: string;
  readonly signerIdentityVerified: boolean;
}

function validateAndDecodeSignaturePng(dataUrl: string): Buffer {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new ConsentSignatureInvalidError(
      "Formato de assinatura inválido. Apenas imagens PNG são aceitas.",
    );
  }

  const base64Payload = dataUrl.slice(PNG_DATA_URL_PREFIX.length).replace(/\s+/g, "");
  if (
    base64Payload.length === 0 ||
    base64Payload.length % 4 !== 0 ||
    !BASE64_REGEX.test(base64Payload)
  ) {
    throw new ConsentSignatureInvalidError("Codificação base64 da assinatura é inválida.");
  }

  const decoded = Buffer.from(base64Payload, "base64");
  if (decoded.byteLength === 0) {
    throw new ConsentSignatureInvalidError("A imagem da assinatura está vazia.");
  }

  if (decoded.byteLength > MAX_SIGNATURE_PNG_BYTES) {
    throw new ConsentSignatureInvalidError(
      "A imagem da assinatura excede o limite máximo de 300 KB.",
    );
  }

  if (decoded.byteLength < PNG_MAGIC_BYTES.length) {
    throw new ConsentSignatureInvalidError("A imagem da assinatura não é um PNG válido.");
  }

  for (let i = 0; i < PNG_MAGIC_BYTES.length; i += 1) {
    if (decoded[i] !== PNG_MAGIC_BYTES[i]) {
      throw new ConsentSignatureInvalidError("A imagem da assinatura não é um PNG válido.");
    }
  }

  return decoded;
}

function computeConsentContentHash(payload: {
  readonly consentId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly templateKey: string;
  readonly title: string;
  readonly bodyText: string;
  readonly signerName: string;
  readonly signerRole: ConsentSignerRole;
  readonly signerCpf: string | null;
  readonly signerIdentityVerified: boolean;
  readonly signatureDataUrl: string;
  readonly signedAtIso: string;
}): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

interface PatientIdentityOnFile {
  readonly birthDate: string;
  readonly cpf: string | null;
  readonly guardianName: string | null;
  readonly guardianCpf: string | null;
}

type SignerIdentityCheck =
  | { readonly ok: true; readonly verified: boolean }
  | { readonly ok: false; readonly reason: ConsentSignerIdentityFailure };

function cpfDigitsMatch(expectedDigits: string, providedDigits: string): boolean {
  const expected = Buffer.from(expectedDigits, "utf8");
  const provided = Buffer.from(providedDigits, "utf8");
  // Both are 11 ASCII digits after validation; the length guard keeps timingSafeEqual total.
  return expected.byteLength === provided.byteLength && timingSafeEqual(expected, provided);
}

/**
 * Decides whether the declared signer may sign for this patient. A minor signs only through
 * the legal guardian; a guardian must be on file; the CPF must match the expected person's
 * CPF when the record has one, and otherwise the signature is accepted as unverified.
 */
function checkSignerIdentity(
  patient: PatientIdentityOnFile,
  signerRole: ConsentSignerRole,
  signerCpf: string | null,
  now: Date,
): SignerIdentityCheck {
  if (signerRole === "PATIENT" && isMinorBirthDate(patient.birthDate, now)) {
    return { ok: false, reason: "MINOR_REQUIRES_GUARDIAN" };
  }

  if (signerRole === "LEGAL_GUARDIAN") {
    const hasGuardianName = (patient.guardianName?.trim() ?? "").length > 0;
    if (!hasGuardianName && patient.guardianCpf === null) {
      return { ok: false, reason: "GUARDIAN_NOT_REGISTERED" };
    }
  }

  const expectedCpf = signerRole === "PATIENT" ? patient.cpf : patient.guardianCpf;
  if (expectedCpf === null) {
    return { ok: true, verified: false };
  }

  if (signerCpf === null) {
    return { ok: false, reason: "CPF_REQUIRED" };
  }

  return cpfDigitsMatch(expectedCpf, stripNonDigits(signerCpf))
    ? { ok: true, verified: true }
    : { ok: false, reason: "CPF_MISMATCH" };
}

type SignAttemptOutcome =
  | { readonly kind: "signed"; readonly result: SignedConsentResult }
  | { readonly kind: "failed"; readonly error: ConsentSignerIdentityError | ConsentTermGoneError };

/**
 * Publicly signs a pending TCLE consent term with a touch-drawn PNG signature.
 * Locks the row `FOR UPDATE`, rejects replays, expired and blocked tokens with 410, checks the
 * signer's identity against the patient record, and writes a fail-closed audit event. A failed
 * identity check is committed (counter + `CONSENT_TERM_SIGN_FAILED`) before the 422 is thrown;
 * the attempt that reaches `MAX_FAILED_SIGN_ATTEMPTS` blocks the term and answers 410.
 * Everything runs in the clinic that issued the token (a suspended clinic's token is a 404), so
 * the signed term and its audit stay in that clinic. `database` is the connection pool to use.
 */
export async function signPublicConsentByToken(
  rawToken: string,
  rawInput: SignPublicConsentInput,
  clientMeta: RequestClientMetadata,
  database?: AppDatabase,
): Promise<SignedConsentResult> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new ConsentTermNotFoundError();
  }

  const parsed = signPublicConsentSchema.parse(rawInput);
  validateAndDecodeSignaturePng(parsed.signatureDataUrl);

  const tokenHash = hashConsentToken(trimmedToken);
  const scope = await scopeOfConsentToken(tokenHash, database);

  const outcome = await scope.run(async (tx): Promise<SignAttemptOutcome> => {
    const [consent] = await tx
      .select()
      .from(consentTerms)
      .where(eq(consentTerms.tokenHash, tokenHash))
      .for("update")
      .limit(1);

    if (consent === undefined) {
      throw new ConsentTermNotFoundError();
    }

    if (consent.status === "SIGNED") {
      throw new ConsentTermGoneError("SIGNED");
    }

    const now = new Date();
    if (consent.status === "EXPIRED" || consent.expiresAt.getTime() <= now.getTime()) {
      throw new ConsentTermGoneError("EXPIRED");
    }

    if (consent.failedSignAttempts >= MAX_FAILED_SIGN_ATTEMPTS) {
      throw new ConsentTermGoneError("BLOCKED");
    }

    const [patient] = await tx
      .select({
        birthDate: patients.birthDate,
        cpf: patients.cpf,
        guardianName: patients.guardianName,
        guardianCpf: patients.guardianCpf,
      })
      .from(patients)
      .where(eq(patients.id, consent.patientId))
      .limit(1);

    if (patient === undefined) {
      throw new ConsentTermNotFoundError();
    }

    const identity = checkSignerIdentity(patient, parsed.signerRole, parsed.signerCpf, now);

    // A blank CPF is a form mistake, not a failed identity check: it spends no attempt.
    if (!identity.ok && identity.reason === "CPF_REQUIRED") {
      return {
        kind: "failed",
        error: new ConsentSignerIdentityError(
          identity.reason,
          MAX_FAILED_SIGN_ATTEMPTS - consent.failedSignAttempts,
        ),
      };
    }

    if (!identity.ok) {
      const failedSignAttempts = consent.failedSignAttempts + 1;
      const blocked = failedSignAttempts >= MAX_FAILED_SIGN_ATTEMPTS;

      await tx
        .update(consentTerms)
        .set({ failedSignAttempts })
        .where(eq(consentTerms.id, consent.id));

      await recordAuditEvent(tx, {
        actorId: null,
        actorRole: "PATIENT_PUBLIC",
        action: "CONSENT_TERM_SIGN_FAILED",
        resourceType: "consent_term",
        resourceId: consent.id,
        patientId: consent.patientId,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          templateKey: consent.templateKey,
          reason: identity.reason,
          signerRole: parsed.signerRole,
          failedSignAttempts,
          blocked,
        },
      });

      return {
        kind: "failed",
        error: blocked
          ? new ConsentTermGoneError("BLOCKED")
          : new ConsentSignerIdentityError(
              identity.reason,
              MAX_FAILED_SIGN_ATTEMPTS - failedSignAttempts,
            ),
      };
    }

    const contentHash = computeConsentContentHash({
      consentId: consent.id,
      patientId: consent.patientId,
      professionalId: consent.professionalId,
      templateKey: consent.templateKey,
      title: consent.title,
      bodyText: consent.bodyText,
      signerName: parsed.signerName,
      signerRole: parsed.signerRole,
      signerCpf: parsed.signerCpf,
      signerIdentityVerified: identity.verified,
      signatureDataUrl: parsed.signatureDataUrl,
      signedAtIso: now.toISOString(),
    });

    await tx
      .update(consentTerms)
      .set({
        status: "SIGNED",
        signedAt: now,
        signerName: parsed.signerName,
        signerRole: parsed.signerRole,
        signerCpf: parsed.signerCpf,
        signerIdentityVerified: identity.verified,
        signatureDataUrl: parsed.signatureDataUrl,
        signerIp: clientMeta.ipAddress,
        contentHash,
      })
      .where(eq(consentTerms.id, consent.id));

    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "PATIENT_PUBLIC",
      action: "CONSENT_TERM_SIGNED",
      resourceType: "consent_term",
      resourceId: consent.id,
      patientId: consent.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        templateKey: consent.templateKey,
        contentHash,
        signerRole: parsed.signerRole,
        hasSignerCpf: parsed.signerCpf !== null,
        signerIdentityVerified: identity.verified,
      },
    });

    return {
      kind: "signed",
      result: {
        id: consent.id,
        status: "SIGNED",
        signedAt: now,
        contentHash,
        signerIdentityVerified: identity.verified,
      },
    };
  });

  if (outcome.kind === "failed") {
    throw outcome.error;
  }
  return outcome.result;
}
