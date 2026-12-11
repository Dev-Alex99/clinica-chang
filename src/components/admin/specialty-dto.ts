import { z } from "zod";

export const specialtyDtoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  namePt: z.string(),
  recordDomain: z.enum(["MEDICAL", "PSYCHOLOGY"]),
  payloadSchemaKey: z.string(),
  defaultDurationMin: z.number().int(),
  defaultFollowUpDays: z.number().int().nullable(),
  isActive: z.boolean(),
});

export type SpecialtyDto = z.infer<typeof specialtyDtoSchema>;

export const specialtyMutationResponseSchema = z.object({
  data: specialtyDtoSchema,
});

/** " · Retorno padrão: N dias" for a specialty's list row; empty when it proposes no return. */
export function formatSpecialtyFollowUp(spec: Pick<SpecialtyDto, "defaultFollowUpDays">): string {
  return spec.defaultFollowUpDays === null
    ? ""
    : ` · Retorno padrão: ${spec.defaultFollowUpDays} dias`;
}
