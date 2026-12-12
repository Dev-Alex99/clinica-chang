/**
 * Typed domain error mapped to HTTP 404 Not Found.
 */
export class PsychologyRecordNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "PSYCHOLOGY_RECORD_NOT_FOUND" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr = "Registro psicológico não encontrado.";

  constructor(recordId: string) {
    super(`Psychology record ${recordId} not found`);
    this.name = "PsychologyRecordNotFoundError";
    this.recordId = recordId;
  }
}

/**
 * Typed domain error mapped to HTTP 404 Not Found when the linked encounter does not exist.
 */
export class PsychologyEncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr = "Atendimento não encontrado.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "PsychologyEncounterNotFoundError";
    this.encounterId = encounterId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when attempting to mutate or re-sign a SIGNED record.
 */
export class PsychologyRecordImmutableError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_IMMUTABLE" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr =
    "Registro psicológico já assinado e imutável. Utilize um adendo para registrar complementações.";

  constructor(recordId: string) {
    super(`Psychology record ${recordId} is signed and immutable`);
    this.name = "PsychologyRecordImmutableError";
    this.recordId = recordId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict for duplicate encounter records or invalid lifecycle state.
 */
export class PsychologyRecordConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "PSYCHOLOGY_RECORD_CONFLICT" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "PsychologyRecordConflictError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
