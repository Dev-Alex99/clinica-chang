/**
 * Typed domain error mapped to HTTP 422 Unprocessable Entity for clinical domain rule violations.
 */
export class ClinicalValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "CLINICAL_VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string, internalMessage?: string) {
    super(internalMessage ?? userMessagePtBr);
    this.name = "ClinicalValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
