/** Domain errors of allergen immunotherapy (spec 04, D7): a stable code, a pt-BR message, a status. */

export class ImmunotherapyCourseNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "IMMUNOTHERAPY_COURSE_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Imunoterapia não encontrada.";

  constructor(courseId: string) {
    super(`Immunotherapy course ${courseId} not found`);
    this.name = "ImmunotherapyCourseNotFoundError";
  }
}

export class ImmunotherapyDoseNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "IMMUNOTHERAPY_DOSE_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Aplicação de imunoterapia não encontrada.";

  constructor(doseId: string) {
    super(`Immunotherapy dose ${doseId} not found`);
    this.name = "ImmunotherapyDoseNotFoundError";
  }
}

/** The course is COMPLETED or STOPPED: no dose and no further change. */
export class ImmunotherapyCourseClosedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_COURSE_CLOSED" as const;
  public readonly userMessagePtBr =
    "Esta imunoterapia foi encerrada e não aceita novas aplicações ou alterações.";

  constructor(courseId: string) {
    super(`Immunotherapy course ${courseId} is closed`);
    this.name = "ImmunotherapyCourseClosedError";
  }
}

export class ImmunotherapyCoursePausedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_COURSE_PAUSED" as const;
  public readonly userMessagePtBr =
    "Esta imunoterapia está pausada. Reative-a antes de registrar a aplicação.";

  constructor(courseId: string) {
    super(`Immunotherapy course ${courseId} is paused`);
    this.name = "ImmunotherapyCoursePausedError";
  }
}

/** The course changed since the doctor loaded it. */
export class ImmunotherapyCourseStaleError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_COURSE_STALE" as const;
  public readonly userMessagePtBr =
    "Esta imunoterapia foi alterada em outra tela. Recarregue e tente novamente.";

  constructor(courseId: string) {
    super(`Immunotherapy course ${courseId} changed since it was read`);
    this.name = "ImmunotherapyCourseStaleError";
  }
}

/** A dose is recorded only while its encounter is in consultation. */
export class ImmunotherapyEncounterNotInProgressError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_ENCOUNTER_NOT_IN_PROGRESS" as const;
  public readonly userMessagePtBr = "A aplicação é registrada durante o atendimento do paciente.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} is not in consultation`);
    this.name = "ImmunotherapyEncounterNotInProgressError";
  }
}

/** The encounter is another patient's or another professional's. */
export class ImmunotherapyEncounterMismatchError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "IMMUNOTHERAPY_ENCOUNTER_MISMATCH" as const;
  public readonly userMessagePtBr = "A aplicação é registrada no seu atendimento deste paciente.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} is not the actor's encounter of the course's patient`);
    this.name = "ImmunotherapyEncounterMismatchError";
  }
}

/** Psychology encounters hold no immunotherapy (spec 04, D1). */
export class ImmunotherapyNotAvailableError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "IMMUNOTHERAPY_NOT_AVAILABLE" as const;
  public readonly userMessagePtBr = "A imunoterapia não se aplica a atendimentos de Psicologia.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} is a psychology session; immunotherapy does not apply`);
    this.name = "ImmunotherapyNotAvailableError";
  }
}

export class ImmunotherapyReactionRecordedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_REACTION_RECORDED" as const;
  public readonly userMessagePtBr = "A reação desta aplicação já foi registrada.";

  constructor(doseId: string) {
    super(`The reaction to immunotherapy dose ${doseId} is already recorded`);
    this.name = "ImmunotherapyReactionRecordedError";
  }
}

/** 409: a late reaction before the immediate one is recorded (ticket 21, A11). */
export class ImmunotherapyReactionNotRecordedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_REACTION_NOT_RECORDED" as const;
  public readonly userMessagePtBr =
    "Registre primeiro a reação ao fim da observação; a reação tardia vem depois dela.";

  constructor(doseId: string) {
    super(`Immunotherapy dose ${doseId} has no immediate reaction yet`);
    this.name = "ImmunotherapyReactionNotRecordedError";
  }
}

/** 409: the dose already has its late reaction (ticket 21, A11). */
export class ImmunotherapyLateReactionRecordedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IMMUNOTHERAPY_LATE_REACTION_RECORDED" as const;
  public readonly userMessagePtBr = "A reação tardia desta aplicação já foi registrada.";

  constructor(doseId: string) {
    super(`The late reaction to immunotherapy dose ${doseId} is already recorded`);
    this.name = "ImmunotherapyLateReactionRecordedError";
  }
}
