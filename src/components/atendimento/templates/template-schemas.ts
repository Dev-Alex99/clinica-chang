import { z } from "zod";
import { CLINICAL_TEMPLATE_CATEGORIES, CLINICAL_TEMPLATE_SCOPES } from "@/db/schema/enums";
import { jsonObjectSchema } from "@/lib/client/api-response";

/*
 * The answers of `/api/v1/templates`. Kept apart from the encounter workspace's schemas
 * (`../clinical/api-schemas`) so "Meus modelos" does not load the prontuário's.
 */

/** A template as listed: `content` is `null` when the stored row no longer fits its category. */
export const clinicalTemplateDtoSchema = z.object({
  id: z.string(),
  professionalId: z.string(),
  category: z.enum(CLINICAL_TEMPLATE_CATEGORIES),
  scope: z.enum(CLINICAL_TEMPLATE_SCOPES),
  title: z.string(),
  trigger: z.string().nullable(),
  compatible: z.boolean(),
  content: jsonObjectSchema.nullable(),
  isOwn: z.boolean(),
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const clinicalTemplateResponseSchema = z.object({ data: clinicalTemplateDtoSchema });

export const clinicalTemplateListResponseSchema = z.object({
  data: z.array(clinicalTemplateDtoSchema),
});

export type ClinicalTemplateListItemDto = z.infer<typeof clinicalTemplateDtoSchema>;
/** A template whose content fits its category, the only kind a form may apply. */
export type ClinicalTemplateDto = ClinicalTemplateListItemDto & {
  readonly content: Record<string, unknown>;
};
