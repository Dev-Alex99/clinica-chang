/** Errors raised by the TCLE services; each carries its HTTP status, code and pt-BR message. */

export class ConsentTermNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CONSENT_TERM_NOT_FOUND" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr = "Termo de consentimento não encontrado.") {
    super("Consent term not found");
    this.name = "ConsentTermNotFoundError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export type ConsentTermGoneReason = "SIGNED" | "EXPIRED" | "BLOCKED";

const GONE_CODES = {
  SIGNED: "CONSENT_TERM_ALREADY_SIGNED",
  EXPIRED: "CONSENT_TERM_EXPIRED",
  BLOCKED: "CONSENT_TERM_BLOCKED",
} as const satisfies Record<ConsentTermGoneReason, string>;

const GONE_MESSAGES: Readonly<Record<ConsentTermGoneReason, string>> = {
  SIGNED: "Este termo de consentimento já foi assinado.",
  EXPIRED: "Este link de assinatura do termo de consentimento expirou.",
  BLOCKED:
    "Este termo foi bloqueado por tentativas inválidas. Solicite um novo link à clínica.",
};

export class ConsentTermGoneError extends Error {
  public readonly statusCode = 410 as const;
  public readonly code: (typeof GONE_CODES)[ConsentTermGoneReason];
  public readonly reason: ConsentTermGoneReason;
  public readonly userMessagePtBr: string;

  constructor(reason: ConsentTermGoneReason) {
    super(`Consent term is no longer available (${reason})`);
    this.name = "ConsentTermGoneError";
    this.code = GONE_CODES[reason];
    this.reason = reason;
    this.userMessagePtBr = GONE_MESSAGES[reason];
  }
}

export type ConsentTermConflictCode =
  | "CONSENT_TERM_NOT_SIGNED"
  | "CONSENT_ENCOUNTER_MISMATCH"
  | "CONSENT_TERM_NOT_BLOCKED"
  | "CONSENT_TERM_ALREADY_REISSUED";

export class ConsentTermConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: ConsentTermConflictCode;
  public readonly userMessagePtBr: string;

  constructor(
    code: ConsentTermConflictCode,
    userMessagePtBr: string,
  ) {
    super(`Consent term conflict (${code})`);
    this.name = "ConsentTermConflictError";
    this.code = code;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class ConsentSignatureInvalidError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "INVALID_SIGNATURE_IMAGE" as const;
  public readonly userMessagePtBr: string;

  constructor(
    userMessagePtBr = "A assinatura enviada é inválida. Assine novamente na área indicada.",
  ) {
    super("Invalid PNG signature data URL");
    this.name = "ConsentSignatureInvalidError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
