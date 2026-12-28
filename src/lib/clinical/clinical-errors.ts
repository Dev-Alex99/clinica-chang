/**
 * `SPECIALTY_FORM_MISMATCH`: the prontuário payload is not the clinical form of its encounter's
 * specialty (for example a draft saved before the form came from configuration). The workspace
 * offers an explicit, audited conversion for it.
 * `PRICK_TEST_CONTROLS_REQUIRED`: a prick test with results lacks its histamine or saline control
 * at the signature (spec 04, D7).
 * `CRITICAL_VALUES_NOT_ACKNOWLEDGED`: an exam order with an active critical value was marked
 * `REVIEWED` without explicit clinician acknowledgment (T-LAB-6).
 */
export type ClinicalValidationErrorCode =
  | "CLINICAL_VALIDATION_ERROR"
  | "SPECIALTY_FORM_MISMATCH"
  | "SPECIALTY_FORM_VERSION_MISMATCH"
  | "PRICK_TEST_CONTROLS_REQUIRED"
  | "CRITICAL_VALUES_NOT_ACKNOWLEDGED";

/**
 * Typed domain error mapped to HTTP 422 Unprocessable Entity for clinical domain rule violations.
 */
export class ClinicalValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code: ClinicalValidationErrorCode;
  public readonly userMessagePtBr: string;

  constructor(
    userMessagePtBr: string,
    internalMessage?: string,
    code: ClinicalValidationErrorCode = "CLINICAL_VALIDATION_ERROR",
  ) {
    super(internalMessage ?? userMessagePtBr);
    this.name = "ClinicalValidationError";
    this.userMessagePtBr = userMessagePtBr;
    this.code = code;
  }
}

/**
 * Typed domain error mapped to HTTP 404 Not Found when a clinical record does not exist.
 */
export class ClinicalRecordNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CLINICAL_RECORD_NOT_FOUND" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr = "Prontuário clínico não encontrado.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} not found`);
    this.name = "ClinicalRecordNotFoundError";
    this.recordId = recordId;
  }
}

/** HTTP 409: the draft was saved elsewhere after this editor loaded it. */
export class ClinicalRecordStaleError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_STALE" as const;
  public readonly userMessagePtBr =
    "Este prontuário foi alterado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} changed since it was loaded`);
    this.name = "ClinicalRecordStaleError";
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when attempting to mutate a SIGNED record (CFM).
 */
export class ClinicalRecordImmutableError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_IMMUTABLE" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr =
    "Prontuário já assinado não pode ser alterado. Utilize um Adendo.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} is SIGNED and immutable`);
    this.name = "ClinicalRecordImmutableError";
    this.recordId = recordId;
  }
}
