import { z } from "zod";

/**
 * Threshold rules of a `categorical` classification (spec 04, D8; ticket 14b): the engine proposes
 * a category from the report's values — measurements, computed formulas, coded answers — and the
 * doctor confirms or changes it (carotid stenosis grade by the SRU 2003 velocity criteria). Rules
 * are read in order; the first whose every condition holds is proposed. A condition on a value not
 * typed yet does not hold. Pending clinical validation (Dra. Adalfa) for every rule a definition
 * ships.
 */

const idSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Identificador inválido.");
const categoryCodeSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,19}$/, "Código de categoria inválido.");

export const COMPARISONS = ["lt", "lte", "gt", "gte"] as const;
export type Comparison = (typeof COMPARISONS)[number];

const numericConditionSchema = z
  .object({
    source: z.enum(["measurement", "formula"]),
    id: idSchema,
    op: z.enum(COMPARISONS),
    value: z.number().finite(),
  })
  .strict();

const codedConditionSchema = z
  .object({
    source: z.literal("coded"),
    id: idSchema,
    codes: z.array(z.string().min(1).max(40)).min(1).max(12),
  })
  .strict();

export const ruleConditionSchema = z.union([numericConditionSchema, codedConditionSchema]);

export const proposalRuleSchema = z
  .object({ category: categoryCodeSchema, when: z.array(ruleConditionSchema).min(1).max(6) })
  .strict();

export type RuleCondition = z.infer<typeof ruleConditionSchema>;
export type ProposalRule = z.infer<typeof proposalRuleSchema>;

/** The report's values a rule reads, in the scope (item) of the classification. */
export interface RuleInputs {
  readonly measurement: (id: string) => number | null;
  readonly formula: (id: string) => number | null;
  readonly coded: (id: string) => string | null;
}

function compare(value: number, op: Comparison, threshold: number): boolean {
  switch (op) {
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
  }
}

function holds(condition: RuleCondition, inputs: RuleInputs): boolean {
  if (condition.source === "coded") {
    const code = inputs.coded(condition.id);
    return code !== null && condition.codes.includes(code);
  }
  const value =
    condition.source === "measurement"
      ? inputs.measurement(condition.id)
      : inputs.formula(condition.id);
  return value !== null && compare(value, condition.op, condition.value);
}

/** The category code of the first rule that holds, or `null` when none does yet. */
export function categoryByRules(rules: readonly ProposalRule[], inputs: RuleInputs): string | null {
  return (
    rules.find((rule) => rule.when.every((condition) => holds(condition, inputs)))?.category ?? null
  );
}
