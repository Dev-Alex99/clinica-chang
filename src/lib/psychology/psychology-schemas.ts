import { z } from "zod";

export const psychologyRecordIdParamSchema = z
  .string()
  .uuid("ID do registro psicológico inválido.");

export const psychologyPatientIdParamSchema = z
  .string()
  .uuid("ID do paciente inválido.");

const optionalNullableText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength, `O campo deve ter no máximo ${maxLength} caracteres.`)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();

/**
 * Confidential psychology session payload encrypted at rest with AES-256-GCM.
 * Aligned with Resolução CFP nº 01/2009 and CODING_STANDARDS.md §2.3 (schemaVersion).
 */
export const psychologySessionContentSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    sessionNumber: z
      .number()
      .int("Número da sessão deve ser um número inteiro.")
      .min(1, "Número da sessão deve ser maior que zero.")
      .max(10000, "Número da sessão inválido.")
      .nullable()
      .optional(),
    demandOrComplaint: z
      .string()
      .trim()
      .min(1, "Demanda ou queixa principal é obrigatória.")
      .max(5000, "Demanda ou queixa principal deve ter no máximo 5000 caracteres."),
    sessionEvolution: z
      .string()
      .trim()
      .min(1, "Evolução da sessão é obrigatória.")
      .max(20000, "Evolução da sessão deve ter no máximo 20000 caracteres."),
    therapeuticPlan: optionalNullableText(10000),
    interventions: optionalNullableText(10000),
    riskAssessment: optionalNullableText(5000),
    nextSessionFocus: optionalNullableText(5000),
  })
  .strict();

export type PsychologySessionContent = z.infer<typeof psychologySessionContentSchema>;
export type PsychologySessionContentInput = z.input<typeof psychologySessionContentSchema>;

/**
 * Input schema for creating a new segregated psychology record (DRAFT).
 * `multidisciplinarySummary` is explicitly optional and stored separately from the
 * confidential encrypted session notes (Art. 1º, Resolução CFP nº 01/2009).
 */
export const createPsychologyRecordSchema = z
  .object({
    encounterId: z.string().uuid("ID do atendimento inválido."),
    sessionNumber: z
      .number()
      .int("Número da sessão deve ser um número inteiro.")
      .min(1, "Número da sessão deve ser maior que zero.")
      .max(10000, "Número da sessão inválido.")
      .nullable()
      .optional(),
    content: psychologySessionContentSchema,
    multidisciplinarySummary: optionalNullableText(2000),
  })
  .strict();

export type CreatePsychologyRecordInput = z.input<typeof createPsychologyRecordSchema>;
export type ParsedCreatePsychologyRecordInput = z.infer<typeof createPsychologyRecordSchema>;

/**
 * Input schema for updating a DRAFT psychology record.
 * SIGNED records are immutable and rejected at the service and DB trigger layers.
 */
export const updatePsychologyRecordSchema = z
  .object({
    /** `updatedAt` of the version being edited; a newer stored version rejects the write. */
    expectedUpdatedAt: z.string().datetime().optional(),
    /** Random id of the editor instance; a retry after a lost response is not a conflict. */
    editorId: z.string().uuid().optional(),
    sessionNumber: z
      .number()
      .int("Número da sessão deve ser um número inteiro.")
      .min(1, "Número da sessão deve ser maior que zero.")
      .max(10000, "Número da sessão inválido.")
      .nullable()
      .optional(),
    content: psychologySessionContentSchema.optional(),
    multidisciplinarySummary: optionalNullableText(2000),
  })
  .strict()
  .refine(
    (data) =>
      data.sessionNumber !== undefined ||
      data.content !== undefined ||
      data.multidisciplinarySummary !== undefined,
    {
      message: "Informe ao menos um campo para atualizar o registro psicológico.",
    },
  );

export type UpdatePsychologyRecordInput = z.input<typeof updatePsychologyRecordSchema>;
export type ParsedUpdatePsychologyRecordInput = z.infer<typeof updatePsychologyRecordSchema>;

/**
 * Input schema for appending an immutable addendum to a SIGNED psychology record.
 */
export const createPsychologyAddendumSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "Conteúdo do adendo é obrigatório.")
      .max(10000, "Conteúdo do adendo deve ter no máximo 10000 caracteres."),
    reason: optionalNullableText(500),
  })
  .strict();

export type CreatePsychologyAddendumInput = z.input<typeof createPsychologyAddendumSchema>;
export type ParsedCreatePsychologyAddendumInput = z.infer<typeof createPsychologyAddendumSchema>;

/**
 * Encrypted JSON envelope stored inside `psychology_record_addendums.encrypted_content`.
 */
export const psychologyAddendumPayloadSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    content: z.string().min(1).max(10000),
    reason: z.string().max(500).nullable().optional(),
  })
  .strict();

export type PsychologyAddendumPayload = z.infer<typeof psychologyAddendumPayloadSchema>;
