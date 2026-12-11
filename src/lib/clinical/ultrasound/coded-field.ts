import { z } from "zod";

/**
 * Coded fields of an ultrasound exam definition (spec 04, D8; ticket 14b): a closed answer per
 * segment and side — patency, compressibility, reflux, waveform — instead of a phrase in the free
 * text. Each declares a `CODED` observation code (category `ULTRASOUND`) whose answers are its
 * options, so the signature projects the chosen answer to `observations.value_code`, qualified like
 * a measurement (its own qualifier and its group item). The free text of the region stays.
 */

const idSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Identificador inválido.");
const textPt = (max: number) => z.string().trim().min(1).max(max);

/** `observation_codes.answers[].code` and `observations.value_code` (varchar(40)). */
const answerCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/, "Código de resposta inválido.");

export const codedFieldOptionSchema = z
  .object({
    code: answerCodeSchema,
    labelPt: textPt(120),
    /** Whether this answer reads as normal (the catalog's `answers[].normal`). */
    normal: z.boolean(),
  })
  .strict();

export const codedFieldSchema = z
  .object({
    id: idSchema,
    /** Self-standing pt-BR label, with its qualifier: "Veia femoral comum direita — perviedade". */
    labelPt: textPt(120),
    /** `display_pt` of the observation code, without the qualifier: "Veia — perviedade". */
    codeDisplayPt: textPt(120),
    observationCode: z.string().regex(/^USG_[A-Z0-9_]{1,36}$/, "Código de observação inválido."),
    qualifierPt: textPt(50).nullable(),
    regionId: idSchema.nullable(),
    groupId: idSchema.nullable(),
    options: z.array(codedFieldOptionSchema).min(2).max(12),
  })
  .strict();

export type UltrasoundCodedField = z.infer<typeof codedFieldSchema>;

/** The chosen answer of a coded field, `undefined` when unanswered or unknown. */
export function codedFieldOption(field: UltrasoundCodedField, code: string) {
  return field.options.find((option) => option.code === code);
}
