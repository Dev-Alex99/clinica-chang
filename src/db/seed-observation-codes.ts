import { sql } from "drizzle-orm";
import { OBSERVATION_CODE_SEEDS } from "../lib/clinical/observation-codes";
import type { ObservationCodeSeed } from "../lib/clinical/observation-codes";
import type { AppDatabase, AppTransaction } from "./index";
import { observationCodes } from "./schema";

/**
 * Upserts the platform's observation codes into the global `observation_codes` catalog (spec 04,
 * D2). The deploy bootstrap runs it before the application opens: `observations.code` references
 * the catalog. The repository is the source of truth for every column but `is_active`, so a code an
 * operator deactivated stays inactive. Never deletes a code. Returns how many codes it shipped.
 */
export async function syncObservationCodes(
  db: AppDatabase | AppTransaction,
  seeds: readonly ObservationCodeSeed[] = OBSERVATION_CODE_SEEDS,
): Promise<number> {
  if (seeds.length === 0) {
    return 0;
  }
  await db
    .insert(observationCodes)
    .values(
      seeds.map((seed) => ({
        code: seed.code,
        loinc: seed.loinc,
        displayPt: seed.displayPt,
        category: seed.category,
        valueType: seed.valueType,
        ucum: seed.ucum,
        decimals: seed.decimals,
        minPlausible: seed.minPlausible,
        maxPlausible: seed.maxPlausible,
        answers: seed.answers,
      })),
    )
    .onConflictDoUpdate({
      target: observationCodes.code,
      set: {
        loinc: sql`excluded.loinc`,
        displayPt: sql`excluded.display_pt`,
        category: sql`excluded.category`,
        valueType: sql`excluded.value_type`,
        ucum: sql`excluded.ucum`,
        decimals: sql`excluded.decimals`,
        minPlausible: sql`excluded.min_plausible`,
        maxPlausible: sql`excluded.max_plausible`,
        answers: sql`excluded.answers`,
      },
    });
  return seeds.length;
}
