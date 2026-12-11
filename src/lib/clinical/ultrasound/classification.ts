import { z } from "zod";
import { proposalRuleSchema } from "./category-rules";

/**
 * Classifications of an ultrasound exam definition, as data (spec 04, D8):
 * - `categorical`: a closed list of categories, each with its pt-BR description and
 *   recommendation (BI-RADS, O-RADS US, carotid stenosis criteria), optionally with threshold
 *   rules over the report's values that propose one (`category-rules.ts`);
 * - `points`: descriptors whose options carry points, and thresholds from the total to a category
 *   (ACR TI-RADS).
 * Either may be per lesion (in a repeatable group). The proposed category is shown while the
 * doctor answers and stays editable; the chosen category is what the payload keeps.
 * Criteria are pending clinical validation (Dra. Adalfa).
 */

const idSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Identificador inválido.");
const codeSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,19}$/, "Código de categoria inválido.");
const textPt = (max: number) => z.string().trim().min(1).max(max);

export const classificationCategorySchema = z
  .object({
    code: codeSchema,
    labelPt: textPt(80),
    descriptionPt: textPt(500),
    recommendationPt: textPt(500).nullable(),
  })
  .strict();

const pointsOptionSchema = z
  .object({
    code: codeSchema,
    labelPt: textPt(120),
    points: z.number().int().min(0).max(10),
    /**
     * Choosing it ends the scoring: the total is this option's points, and no other descriptor is
     * added or needed (ACR TI-RADS spongiform: "do not add further points for other categories").
     */
    endsScoring: z.literal(true).optional(),
  })
  .strict();

const pointsDescriptorSchema = z
  .object({
    id: idSchema,
    labelPt: textPt(120),
    /** More than one option may apply (echogenic foci); their points add up. */
    multiple: z.boolean(),
    options: z.array(pointsOptionSchema).min(1).max(20),
  })
  .strict();

const commonShape = {
  id: idSchema,
  labelPt: textPt(120),
  /** The repeatable group (lesion) it classifies one by one; `null` for the whole exam. */
  groupId: idSchema.nullable(),
  categories: z.array(classificationCategorySchema).min(1).max(20),
};

export const classificationDefinitionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("categorical"),
      ...commonShape,
      /** Threshold rules the engine proposes a category from (ticket 14b); absent: the doctor chooses. */
      proposalRules: z.array(proposalRuleSchema).min(1).max(20).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("points"),
      ...commonShape,
      descriptors: z.array(pointsDescriptorSchema).min(1).max(20),
      /** Ascending `minPoints`, the first at 0: the category is the last threshold the total reaches. */
      thresholds: z
        .array(z.object({ minPoints: z.number().int().min(0), category: codeSchema }).strict())
        .min(1),
    })
    .strict(),
]);

export type ClassificationDefinition = z.infer<typeof classificationDefinitionSchema>;
export type PointsClassification = Extract<ClassificationDefinition, { kind: "points" }>;
export type ClassificationCategory = z.infer<typeof classificationCategorySchema>;

/** Chosen option codes by descriptor id. */
export type ClassificationAnswers = Readonly<Record<string, readonly string[]>>;

export type CategoryProposal =
  /** `points` is the total of a `points` classification, `null` for a threshold rule. */
  | {
      readonly status: "OK";
      readonly points: number | null;
      readonly category: ClassificationCategory;
    }
  /** A descriptor is unanswered: no total yet. */
  | { readonly status: "INCOMPLETE"; readonly missingDescriptorIds: readonly string[] }
  /** No threshold rule holds with the values typed so far. */
  | { readonly status: "NO_RULE_MET" };

/** The category the answers of a `points` classification reach; answers are assumed valid. */
export function proposeCategory(
  classification: PointsClassification,
  answers: ClassificationAnswers,
): CategoryProposal {
  const chosen = classification.descriptors.flatMap((descriptor) =>
    (answers[descriptor.id] ?? []).flatMap((code) =>
      descriptor.options.filter((option) => option.code === code),
    ),
  );
  const cutoff = chosen.find((option) => option.endsScoring === true);
  if (cutoff !== undefined) {
    return {
      status: "OK",
      points: cutoff.points,
      category: categoryForPoints(classification, cutoff.points),
    };
  }
  // A multiple-choice descriptor needs an answer too: its "none" option is a choice, and an
  // unanswered one may hide points that change the category (TI-RADS punctate foci, review N21).
  const missing = classification.descriptors
    .filter((descriptor) => (answers[descriptor.id] ?? []).length === 0)
    .map((descriptor) => descriptor.id);
  if (missing.length > 0) {
    return { status: "INCOMPLETE", missingDescriptorIds: missing };
  }
  const points = chosen.reduce((total, option) => total + option.points, 0);
  return { status: "OK", points, category: categoryForPoints(classification, points) };
}

function categoryForPoints(
  classification: PointsClassification,
  points: number,
): ClassificationCategory {
  const threshold = [...classification.thresholds]
    .reverse()
    .find((candidate) => points >= candidate.minPoints);
  const category = classification.categories.find(
    (candidate) => candidate.code === threshold?.category,
  );
  if (category === undefined) {
    throw new Error(
      `Classification ${classification.id} has no category for ${String(points)} points`,
    );
  }
  return category;
}

/** The category of `code`, or `undefined` when the classification has none. */
export function categoryOf(
  classification: ClassificationDefinition,
  code: string,
): ClassificationCategory | undefined {
  return classification.categories.find((category) => category.code === code);
}
