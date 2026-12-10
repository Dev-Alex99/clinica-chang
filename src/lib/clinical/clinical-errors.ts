/**
 * `SPECIALTY_FORM_MISMATCH`: the prontuário payload is not the clinical form of its encounter's
 * specialty (for example a draft saved before the form came from configuration). The workspace
 * offers an explicit, audited conversion for it.
 */
export type ClinicalValidationErrorCode = "CLINICAL_VALIDATION_ERROR" | "SPECIALTY_FORM_MISMATCH";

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
