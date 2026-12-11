/**
 * The vocabulary of allergen immunotherapy (spec 04, D7, OD8): a course and the doses the doctor
 * applies. No imports, so the Drizzle schema, the services and client components share it.
 *
 * Pending clinical validation (Dra. Adalfa): the default intervals per phase, the 30 minutes of
 * observation after each dose and the grading of the reaction (NONE / LOCAL / SYSTEMIC).
 */

export const IMMUNOTHERAPY_COURSE_STATUSES = ["ACTIVE", "PAUSED", "COMPLETED", "STOPPED"] as const;
export type ImmunotherapyCourseStatus = (typeof IMMUNOTHERAPY_COURSE_STATUSES)[number];

/** A course in one of these states is closed: no dose, no further change. */
export const CLOSED_IMMUNOTHERAPY_COURSE_STATUSES: readonly ImmunotherapyCourseStatus[] = [
  "COMPLETED",
  "STOPPED",
];

export const IMMUNOTHERAPY_PHASES = ["INDUCTION", "MAINTENANCE"] as const;
export type ImmunotherapyPhase = (typeof IMMUNOTHERAPY_PHASES)[number];

export const IMMUNOTHERAPY_ARMS = ["LEFT", "RIGHT"] as const;
export type ImmunotherapyArm = (typeof IMMUNOTHERAPY_ARMS)[number];

export const IMMUNOTHERAPY_REACTION_GRADES = ["NONE", "LOCAL", "SYSTEMIC"] as const;
export type ImmunotherapyReactionGrade = (typeof IMMUNOTHERAPY_REACTION_GRADES)[number];

/**
 * When a reaction showed: `IMMEDIATE`, the one read at the end of the observation (one per dose);
 * `LATE`, a local or systemic reaction reported afterwards, once, after the immediate one
 * (ticket 21, A11). Pending clinical validation with the grading.
 */
export const IMMUNOTHERAPY_REACTION_ONSETS = ["IMMEDIATE", "LATE"] as const;
export type ImmunotherapyReactionOnset = (typeof IMMUNOTHERAPY_REACTION_ONSETS)[number];

export const IMMUNOTHERAPY_COURSE_STATUS_LABELS: Readonly<
  Record<ImmunotherapyCourseStatus, string>
> = {
  ACTIVE: "Ativo",
  PAUSED: "Pausado",
  COMPLETED: "Concluído",
  STOPPED: "Interrompido",
};

export const IMMUNOTHERAPY_PHASE_LABELS: Readonly<Record<ImmunotherapyPhase, string>> = {
  INDUCTION: "Indução",
  MAINTENANCE: "Manutenção",
};

export const IMMUNOTHERAPY_ARM_LABELS: Readonly<Record<ImmunotherapyArm, string>> = {
  LEFT: "Braço esquerdo",
  RIGHT: "Braço direito",
};

export const IMMUNOTHERAPY_REACTION_LABELS: Readonly<Record<ImmunotherapyReactionGrade, string>> = {
  NONE: "Sem reação",
  LOCAL: "Reação local",
  SYSTEMIC: "Reação sistêmica",
};

/** Interval proposed when the doctor picks a phase; the course keeps its own (pending validation). */
export const DEFAULT_INTERVAL_DAYS: Readonly<Record<ImmunotherapyPhase, number>> = {
  INDUCTION: 7,
  MAINTENANCE: 30,
};

export const MAX_INTERVAL_DAYS = 120;

/** Observation after each application (pending clinical validation). */
export const OBSERVATION_MINUTES = 30;
