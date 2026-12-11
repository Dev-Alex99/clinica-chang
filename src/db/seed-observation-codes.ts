import { inArray, sql } from "drizzle-orm";
import { OBSERVATION_PANEL_SEEDS } from "../lib/clinical/lab-observation-codes";
import type { ObservationPanelSeed } from "../lib/clinical/lab-observation-codes";
import { OBSERVATION_CODE_SEEDS } from "../lib/clinical/observation-codes";
import type { ObservationCodeSeed } from "../lib/clinical/observation-codes";
import type { AppDatabase, AppTransaction } from "./index";
import { observationCodeReferenceRanges, observationCodes, observationPanelMembers, observationPanels } from "./schema";

/** Serializes two bootstraps rewriting the same reference ranges and panel members. */
const CATALOG_SYNC_LOCK = "observation-catalog-sync";

/**
 * Upserts the platform's observation codes into the global `observation_codes` catalog (spec 04,
 * D2), with their default reference ranges, and the lab panels (D4). The deploy bootstrap runs it
 * before the application opens: `observations.code` references the catalog. The repository is the
 * source of truth for every column but `is_active`, so a code or panel an operator deactivated stays
 * inactive. Never deletes a code or a panel; the ranges and members of a shipped code or panel are
 * replaced by the shipped ones. One transaction. Returns how many codes it shipped.
 */
export async function syncObservationCodes(
  db: AppDatabase | AppTransaction,
  seeds: readonly ObservationCodeSeed[] = OBSERVATION_CODE_SEEDS,
  panels: readonly ObservationPanelSeed[] = seeds === OBSERVATION_CODE_SEEDS ? OBSERVATION_PANEL_SEEDS : [],
): Promise<number> {
  if (seeds.length === 0) {
    return 0;
  }
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${CATALOG_SYNC_LOCK}, 0))`);
    await tx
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
          defaultReferenceLow: seed.defaultReferenceLow ?? null,
          defaultReferenceHigh: seed.defaultReferenceHigh ?? null,
          defaultReferenceText: seed.defaultReferenceText ?? null,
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
          defaultReferenceLow: sql`excluded.default_reference_low`,
          defaultReferenceHigh: sql`excluded.default_reference_high`,
          defaultReferenceText: sql`excluded.default_reference_text`,
        },
      });

    const withRanges = seeds.filter((seed) => seed.referenceRanges !== undefined);
    if (withRanges.length > 0) {
      await tx.delete(observationCodeReferenceRanges).where(
        inArray(
          observationCodeReferenceRanges.code,
          withRanges.map((seed) => seed.code),
        ),
      );
      const rows = withRanges.flatMap((seed) =>
        (seed.referenceRanges ?? []).map((range) => ({
          code: seed.code,
          biologicalSex: range.biologicalSex,
          ageFromDays: range.ageFromDays,
          ageToDays: range.ageToDays,
          referenceLow: range.low,
          referenceHigh: range.high,
          referenceText: range.text,
        })),
      );
      if (rows.length > 0) {
        await tx.insert(observationCodeReferenceRanges).values(rows);
      }
    }

    if (panels.length > 0) {
      await tx
        .insert(observationPanels)
        .values(panels.map((panel) => ({ code: panel.code, displayPt: panel.displayPt })))
        .onConflictDoUpdate({ target: observationPanels.code, set: { displayPt: sql`excluded.display_pt` } });
      await tx.delete(observationPanelMembers).where(
        inArray(
          observationPanelMembers.panelCode,
          panels.map((panel) => panel.code),
        ),
      );
      await tx.insert(observationPanelMembers).values(
        panels.flatMap((panel) =>
          panel.members.map((observationCode, position) => ({ panelCode: panel.code, observationCode, position })),
        ),
      );
    }
  });
  return seeds.length;
}
