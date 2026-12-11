import { z } from "zod";

/**
 * The versions of `clinical_records.specialty_payload` (spec 04, D5). A prontuário keeps the
 * version of its form from its creation; a published version never changes, so every version a
 * record may carry stays here to read and export what was signed.
 *
 * - Version 1 of each specialty is the flat payload of before spec 04 (`{ specialty,
 *   schemaVersion: 1, ...fields }`), read exactly as stored so no signed `content_hash` changes.
 * - Every later version is the envelope `{ specialty, schemaVersion, values }`
 *   (`versionedPayloadSchema`).
 *
 * The union dispatches on the pair `(specialty, schemaVersion)` and reports the chosen version's
 * own issues, with their pt-BR messages and paths.
 */

/** The two keys every payload version carries, whatever its shape. */
type PayloadHeaderShape = {
  readonly specialty: z.ZodLiteral<string>;
  readonly schemaVersion: z.ZodLiteral<number>;
};

/** One version of one specialty's payload, keyed by the literals of its schema. */
export interface PayloadVariant<Output, Input = Output> {
  readonly specialty: string;
  readonly schemaVersion: number;
  readonly schema: z.ZodType<Output, z.ZodTypeDef, Input>;
}

export function payloadVariant<
  Shape extends z.ZodRawShape & PayloadHeaderShape,
  UnknownKeys extends z.UnknownKeysParam,
>(
  schema: z.ZodObject<Shape, UnknownKeys>,
): PayloadVariant<
  z.output<z.ZodObject<Shape, UnknownKeys>>,
  z.input<z.ZodObject<Shape, UnknownKeys>>
> {
  return {
    specialty: schema.shape.specialty.value,
    schemaVersion: schema.shape.schemaVersion.value,
    schema,
  };
}

/** The envelope of every payload version after 1: the form's fields live under `values`. */
export function versionedPayloadSchema<
  Specialty extends string,
  Version extends number,
  Values extends z.ZodTypeAny,
>(
  specialty: Specialty,
  schemaVersion: Version,
  values: Values,
): z.ZodObject<
  { specialty: z.ZodLiteral<Specialty>; schemaVersion: z.ZodLiteral<Version>; values: Values },
  "strict"
> {
  return z
    .object({ specialty: z.literal(specialty), schemaVersion: z.literal(schemaVersion), values })
    .strict("Campo não permitido no formulário da especialidade.");
}

const payloadHeaderSchema = z.object({
  specialty: z.string({ required_error: "Especialidade do formulário é obrigatória." }),
  schemaVersion: z.number({ required_error: "Versão do formulário é obrigatória." }).int(),
});

function variantKey(specialty: string, schemaVersion: number): string {
  return `${specialty} v${schemaVersion}`;
}

/**
 * The payload union over the given versions; two variants with the same key are a coding error.
 * Any value reaches the dispatch (`Input` only types what callers write); the chosen version's
 * schema validates it.
 */
export function specialtyPayloadUnion<Output, Input = Output>(
  variants: readonly PayloadVariant<Output, Input>[],
): z.ZodEffects<z.ZodType<Input>, Output, Input> {
  const byKey = new Map<string, PayloadVariant<Output, Input>>();
  for (const variant of variants) {
    const key = variantKey(variant.specialty, variant.schemaVersion);
    if (byKey.has(key)) {
      throw new Error(`Duplicate specialty payload variant ${key}`);
    }
    byKey.set(key, variant);
  }
  const specialties = new Set(variants.map((variant) => variant.specialty));

  return z.custom<Input>().transform((raw, ctx): Output => {
    const header = payloadHeaderSchema.safeParse(raw);
    if (!header.success) {
      for (const issue of header.error.issues) ctx.addIssue(issue);
      return z.NEVER;
    }
    const { specialty, schemaVersion } = header.data;
    const variant = byKey.get(variantKey(specialty, schemaVersion));
    if (variant === undefined) {
      ctx.addIssue(
        specialties.has(specialty)
          ? {
              code: z.ZodIssueCode.custom,
              path: ["schemaVersion"],
              message: "Versão do formulário não suportada.",
            }
          : {
              code: z.ZodIssueCode.custom,
              path: ["specialty"],
              message: "Especialidade do formulário inválida.",
            },
      );
      return z.NEVER;
    }
    const parsed = variant.schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) ctx.addIssue(issue);
      return z.NEVER;
    }
    return parsed.data;
  });
}
