import { z } from "zod";
import { COUNCIL_TYPES, RECORD_DOMAINS } from "@/db/schema/enums";
import { medicalFormKeySchema } from "@/lib/clinical/specialty-form-key";

const defaultDurationMinutesSchema = z.coerce
  .number()
  .int("A duração padrão deve ser um número inteiro.")
  .min(5, "A duração mínima é de 5 minutos.")
  .max(240, "A duração máxima é de 240 minutos.");

export const createSpecialtySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da especialidade.").max(120),
  code: z.string().trim().min(2).max(40).optional(),
  defaultDurationMinutes: defaultDurationMinutesSchema.optional().default(30),
  requiresCouncilType: z.enum(COUNCIL_TYPES).optional(),
  recordDomain: z.enum(RECORD_DOMAINS).optional(),
  /** "Formulário clínico" of a medical specialty; Clínica Geral when omitted. */
  formKey: medicalFormKeySchema.optional(),
});

export type CreateSpecialtyInput = z.input<typeof createSpecialtySchema>;

export const updateSpecialtySchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome da especialidade.").max(120).optional(),
    defaultDurationMinutes: defaultDurationMinutesSchema.optional(),
    isActive: z.boolean().optional(),
    recordDomain: z.enum(RECORD_DOMAINS).optional(),
    formKey: medicalFormKeySchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.defaultDurationMinutes !== undefined ||
      value.isActive !== undefined ||
      value.recordDomain !== undefined ||
      value.formKey !== undefined,
    { message: "Informe ao menos uma alteração para a especialidade." },
  );

export type UpdateSpecialtyInput = z.input<typeof updateSpecialtySchema>;
