export class EncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr: string;

  constructor(encounterId: string, userMessagePtBr?: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "EncounterNotFoundError";
    this.encounterId = encounterId;
    this.userMessagePtBr = userMessagePtBr ?? "Atendimento não encontrado.";
  }
}

export class OptimisticLockError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "OPTIMISTIC_LOCK_CONFLICT" as const;
  public readonly encounterId: string;
  public readonly expectedVersion: number;
  public readonly userMessagePtBr =
    "Este atendimento foi atualizado por outro usuário. Recarregue a fila." as const;

  constructor(encounterId: string, expectedVersion: number) {
    super(
      `Optimistic lock conflict on encounter ${encounterId} (expected version ${expectedVersion})`,
    );
    this.name = "OptimisticLockError";
    this.encounterId = encounterId;
    this.expectedVersion = expectedVersion;
  }
}

export class EncounterConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ENCOUNTER_CONFLICT" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "EncounterConflictError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class EncounterValidationError extends Error {
  public readonly statusCode = 400 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "EncounterValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}
