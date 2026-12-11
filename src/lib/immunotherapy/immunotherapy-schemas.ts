import { z } from "zod";
import {
  IMMUNOTHERAPY_ARMS,
  IMMUNOTHERAPY_COURSE_STATUSES,
  IMMUNOTHERAPY_PHASES,
  IMMUNOTHERAPY_REACTION_GRADES,
  IMMUNOTHERAPY_REACTION_ONSETS,
  MAX_INTERVAL_DAYS,
} from "./immunotherapy-vocabulary";

/**
 * Inputs and views of allergen immunotherapy (spec 04, D7). No server dependencies: the routes
 * parse the bodies with these schemas and the client parses the responses with the views'.
 */

const requiredText = (label: string, max: number) =>
  z
    .string({ required_error: `Informe ${label}.` })
    .trim()
    .min(1, `Informe ${label}.`)
    .max(
      max,
      `${label[0]?.toUpperCase() ?? ""}${label.slice(1)} deve ter no máximo ${max} caracteres.`,
    );

const intervalDaysSchema = z
  .number({ invalid_type_error: "Informe o intervalo em dias." })
  .int("O intervalo deve ser um número inteiro de dias.")
  .min(1, "O intervalo deve ser de pelo menos 1 dia.")
  .max(MAX_INTERVAL_DAYS, `O intervalo deve ser de no máximo ${MAX_INTERVAL_DAYS} dias.`);

const scheduleDescriptionSchema = z
  .string()
  .trim()
  .max(300, "O esquema deve ter no máximo 300 caracteres.")
  .transform((value) => (value.length === 0 ? null : value))
  .nullable();

export const startImmunotherapyCourseInputSchema = z
  .object({
    allergens: requiredText("os alérgenos", 300),
    manufacturer: requiredText("o fabricante", 120),
    lotNumber: requiredText("o lote", 60),
    concentration: requiredText("a concentração", 60),
    phase: z.enum(IMMUNOTHERAPY_PHASES, { errorMap: () => ({ message: "Fase inválida." }) }),
    scheduleDescription: scheduleDescriptionSchema.optional(),
    intervalDays: intervalDaysSchema,
  })
  .strict();

export type StartImmunotherapyCourseInput = z.input<typeof startImmunotherapyCourseInputSchema>;

export const updateImmunotherapyCourseInputSchema = z
  .object({
    /** The course's `updatedAt` as the doctor loaded it (optimistic lock). */
    expectedUpdatedAt: z
      .string()
      .datetime({ offset: true, message: "Versão da imunoterapia inválida." }),
    lotNumber: requiredText("o lote", 60).optional(),
    concentration: requiredText("a concentração", 60).optional(),
    phase: z
      .enum(IMMUNOTHERAPY_PHASES, { errorMap: () => ({ message: "Fase inválida." }) })
      .optional(),
    scheduleDescription: scheduleDescriptionSchema.optional(),
    intervalDays: intervalDaysSchema.optional(),
    status: z
      .enum(IMMUNOTHERAPY_COURSE_STATUSES, { errorMap: () => ({ message: "Situação inválida." }) })
      .optional(),
  })
  .strict();

export type UpdateImmunotherapyCourseInput = z.input<typeof updateImmunotherapyCourseInputSchema>;

export const recordImmunotherapyDoseInputSchema = z
  .object({
    encounterId: z.string().uuid("Identificador de atendimento inválido."),
    doseMl: z
      .number({ invalid_type_error: "Informe a dose em ml." })
      .gt(0, "A dose deve ser maior que zero.")
      .max(5, "A dose deve ser de no máximo 5 ml.")
      .multipleOf(0.01, "A dose aceita no máximo duas casas decimais."),
    arm: z.enum(IMMUNOTHERAPY_ARMS, {
      errorMap: () => ({ message: "Informe o braço da aplicação." }),
    }),
    /** When the injection was given; the server's clock when omitted. */
    administeredAt: z
      .string()
      .datetime({ offset: true, message: "Horário da aplicação inválido." })
      .optional(),
  })
  .strict();

export type RecordImmunotherapyDoseInput = z.input<typeof recordImmunotherapyDoseInputSchema>;

export const recordImmunotherapyReactionInputSchema = z
  .object({
    /** `LATE`: a reaction reported after the immediate one (ticket 21, A11); `IMMEDIATE` when omitted. */
    onset: z
      .enum(IMMUNOTHERAPY_REACTION_ONSETS, {
        errorMap: () => ({ message: "Momento da reação inválido." }),
      })
      .optional(),
    grade: z.enum(IMMUNOTHERAPY_REACTION_GRADES, {
      errorMap: () => ({ message: "Informe a reação." }),
    }),
    detail: z.string().trim().max(2000, "O detalhe deve ter no máximo 2000 caracteres.").optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.onset === "LATE" && input.grade === "NONE") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["grade"],
        message: "Uma reação tardia é local ou sistêmica.",
      });
    }
    if (input.grade !== "NONE" && (input.detail === undefined || input.detail.length === 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["detail"],
        message: "Descreva a reação.",
      });
    }
  });

export type RecordImmunotherapyReactionInput = z.input<
  typeof recordImmunotherapyReactionInputSchema
>;

export const immunotherapyReactionViewSchema = z.object({
  grade: z.enum(IMMUNOTHERAPY_REACTION_GRADES),
  detail: z.string().nullable(),
  recordedAt: z.string().datetime({ offset: true }),
});

export const immunotherapyDoseViewSchema = z.object({
  id: z.string().uuid(),
  courseId: z.string().uuid(),
  encounterId: z.string().uuid(),
  doseNumber: z.number().int(),
  administeredAt: z.string().datetime({ offset: true }),
  doseMl: z.number(),
  arm: z.enum(IMMUNOTHERAPY_ARMS),
  lotNumber: z.string(),
  concentration: z.string(),
  phase: z.enum(IMMUNOTHERAPY_PHASES),
  administeredByName: z.string(),
  observationEndsAt: z.string().datetime({ offset: true }),
  /** The reaction read at the end of the observation. */
  reaction: immunotherapyReactionViewSchema.nullable(),
  /** A local or systemic reaction reported after the immediate one (ticket 21, A11). */
  lateReaction: immunotherapyReactionViewSchema.nullable(),
});

export type ImmunotherapyDoseView = z.infer<typeof immunotherapyDoseViewSchema>;

export const immunotherapyCourseViewSchema = z.object({
  id: z.string().uuid(),
  patientId: z.string().uuid(),
  allergens: z.string(),
  manufacturer: z.string(),
  lotNumber: z.string(),
  concentration: z.string(),
  phase: z.enum(IMMUNOTHERAPY_PHASES),
  scheduleDescription: z.string().nullable(),
  intervalDays: z.number().int(),
  status: z.enum(IMMUNOTHERAPY_COURSE_STATUSES),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  /** `YYYY-MM-DD` (America/Bahia), or `null` (no dose yet, or the course is not ACTIVE). */
  nextDoseDate: z.string().nullable(),
  /** Oldest first. */
  doses: z.array(immunotherapyDoseViewSchema),
});

export type ImmunotherapyCourseView = z.infer<typeof immunotherapyCourseViewSchema>;

/** A dose of the actor's whose reaction is still to be recorded: the home's "Em observação". */
export const immunotherapyObservationSchema = z.object({
  doseId: z.string().uuid(),
  courseId: z.string().uuid(),
  patientId: z.string().uuid(),
  patientDisplayName: z.string(),
  encounterId: z.string().uuid(),
  administeredAt: z.string().datetime({ offset: true }),
  observationEndsAt: z.string().datetime({ offset: true }),
});

export type ImmunotherapyObservation = z.infer<typeof immunotherapyObservationSchema>;

/** What the one-click close of an encounter needs to know about its immunotherapy. */
export const encounterImmunotherapySchema = z.object({
  pendingReactions: z.array(
    z.object({
      doseId: z.string().uuid(),
      observationEndsAt: z.string().datetime({ offset: true }),
    }),
  ),
  /** Earliest next date of the courses dosed in this encounter. */
  nextDoseDate: z.string().nullable(),
});

export type EncounterImmunotherapy = z.infer<typeof encounterImmunotherapySchema>;
