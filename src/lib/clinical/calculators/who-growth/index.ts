import { correctedAge } from "./corrected-age";
import { assessGrowth } from "./who-growth";

export * from "./corrected-age";
export * from "./who-growth";

/**
 * Entries for the calculator registry (`CalculatorId`, spec 04 D5) that form definitions cite by
 * id. Pending clinical validation (Dra. Adalfa).
 */
export const WHO_GROWTH_CALCULATORS = {
  who_growth_for_age: assessGrowth,
  corrected_age: correctedAge,
} as const;

export type WhoGrowthCalculatorId = keyof typeof WHO_GROWTH_CALCULATORS;
