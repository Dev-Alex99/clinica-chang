import { z } from "zod";
import { COUNCIL_TYPES, RECORD_DOMAINS } from "@/db/schema/enums";
import { medicalFormKeySchema } from "@/lib/clinical/specialty-form-key";

const defaultDurationMinutesSchema = z.coerce
  .number()
  .int("A duração padrão deve ser um número inteiro.")
  .min(5, "A duração mínima é de 5 minutos.")
  .max(240, "A duração máxima é de 240 minutos.");

/** Return interval "Assinar, finalizar e chamar próximo" proposes (spec 03, D10); `null`: none. */
const defaultFollowUpDaysSchema = z
  .number()
  .int("O retorno padrão deve ser um número inteiro de dias.")
  .min(1, "O retorno padrão deve ser de pelo menos 1 dia.")
  .max(3650, "O retorno padrão deve ser de no máximo 3650 dias.")
  .nullable();

export const createSpecialtySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da especialidade.").max(120),
  code: z.string().trim().min(2).max(40).optional(),
  defaultDurationMinutes: defaultDurationMinutesSchema.optional().default(30),
  defaultFollowUpDays: defaultFollowUpDaysSchema.optional().default(null),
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
    defaultFollowUpDays: defaultFollowUpDaysSchema.optional(),
    isActive: z.boolean().optional(),
    recordDomain: z.enum(RECORD_DOMAINS).optional(),
    formKey: medicalFormKeySchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.defaultDurationMinutes !== undefined ||
      value.defaultFollowUpDays !== undefined ||
      value.isActive !== undefined ||
      value.recordDomain !== undefined ||
      value.formKey !== undefined,
    { message: "Informe ao menos uma alteração para a especialidade." },
  );

export type UpdateSpecialtyInput = z.input<typeof updateSpecialtySchema>;
