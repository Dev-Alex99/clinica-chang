import { asc, inArray, sql } from "drizzle-orm";
import { OBSERVATION_PANEL_SEEDS } from "../lib/clinical/lab-observation-codes";
import type { ObservationPanelSeed } from "../lib/clinical/lab-observation-codes";
import { OBSERVATION_CODE_SEEDS } from "../lib/clinical/observation-codes";
import type { ObservationCodeSeed } from "../lib/clinical/observation-codes";
import type { AppDatabase, AppTransaction } from "./index";
import { observationCodeReferenceRanges, observationPanelMembers } from "./schema";

/** Serializes two bootstraps rewriting the same reference ranges and panel members. */
const CATALOG_SYNC_LOCK = "observation-catalog-sync";

/**
 * The catalog sync's advisory lock, held to the end of the transaction. Each step below takes it
 * before reading what it compares, so two bootstraps never both rewrite the same rows; taking it
 * again in the same transaction is free.
 */
async function lockObservationCatalog(tx: AppTransaction): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${CATALOG_SYNC_LOCK}, 0))`);
}

/** A shipped code whose value type changed although observations already use it (review N5). */
export class ObservationCodeValueTypeChangeError extends Error {
  constructor(codes: readonly string[]) {
    super(
      `Observation codes in use cannot change their value type: ${codes.join(", ")}. Ship a new code and deactivate the old one.`,
    );
    this.name = "ObservationCodeValueTypeChangeError";
  }
}

/** The seeds as one JSON parameter, read back with `jsonb_to_recordset` (types as the table's). */
function incomingCodes(seeds: readonly ObservationCodeSeed[]) {
  const rows = seeds.map((seed) => ({
    code: seed.code,
    loinc: seed.loinc,
    display_pt: seed.displayPt,
    category: seed.category,
    value_type: seed.valueType,
    ucum: seed.ucum,
    decimals: seed.decimals,
    min_plausible: seed.minPlausible,
    max_plausible: seed.maxPlausible,
    answers: seed.answers,
    default_reference_low: seed.defaultReferenceLow ?? null,
    default_reference_high: seed.defaultReferenceHigh ?? null,
    default_reference_text: seed.defaultReferenceText ?? null,
  }));
  return sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS incoming(
    code varchar(40), loinc varchar(20), display_pt varchar(200), category observation_category,
    value_type observation_value_type, ucum varchar(20), decimals smallint, min_plausible numeric(7, 2),
    max_plausible numeric(7, 2), answers jsonb, default_reference_low numeric(7, 2),
    default_reference_high numeric(7, 2), default_reference_text varchar(200))`;
}

/** A range as the table stores it (2 decimals), so a shipped range and its stored row compare equal. */
interface ComparableRange {
  readonly biologicalSex: string | null;
  readonly ageFromDays: number | null;
  readonly ageToDays: number | null;
  readonly low: number | null;
  readonly high: number | null;
  readonly text: string | null;
}

function rangeKey(range: ComparableRange): string {
  const decimal = (value: number | null): string => (value === null ? "-" : value.toFixed(2));
  return [
    range.biologicalSex ?? "-",
    range.ageFromDays ?? "-",
    range.ageToDays ?? "-",
    decimal(range.low),
    decimal(range.high),
    range.text ?? "-",
  ].join("|");
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  const sortedLeft = [...left].sort();
  const sortedRight = [...right].sort();
  return (
    sortedLeft.length === sortedRight.length &&
    sortedLeft.every((key, index) => key === sortedRight[index])
  );
}

/** Inserts the new codes and updates the changed ones; refuses a value-type change of a code in use. */
async function syncCodes(tx: AppTransaction, seeds: readonly ObservationCodeSeed[]): Promise<void> {
  await lockObservationCatalog(tx);
  const retyped = await tx.execute<{ code: string }>(sql`
    SELECT current.code FROM observation_codes AS current JOIN ${incomingCodes(seeds)} ON incoming.code = current.code
     WHERE current.value_type <> incoming.value_type
       AND EXISTS (SELECT 1 FROM observations WHERE observations.code = current.code)
     ORDER BY current.code`);
  if (retyped.rows.length > 0) {
    throw new ObservationCodeValueTypeChangeError(retyped.rows.map((row) => row.code));
  }
  await tx.execute(sql`
    INSERT INTO observation_codes (code, loinc, display_pt, category, value_type, ucum, decimals, min_plausible,
                                   max_plausible, answers, default_reference_low, default_reference_high, default_reference_text)
    SELECT code, loinc, display_pt, category, value_type, ucum, decimals, min_plausible, max_plausible, answers,
           default_reference_low, default_reference_high, default_reference_text
      FROM ${incomingCodes(seeds)}
    ON CONFLICT (code) DO NOTHING`);
  await tx.execute(sql`
    UPDATE observation_codes AS current
       SET loinc = incoming.loinc, display_pt = incoming.display_pt, category = incoming.category,
           value_type = incoming.value_type, ucum = incoming.ucum, decimals = incoming.decimals,
           min_plausible = incoming.min_plausible, max_plausible = incoming.max_plausible, answers = incoming.answers,
           default_reference_low = incoming.default_reference_low, default_reference_high = incoming.default_reference_high,
           default_reference_text = incoming.default_reference_text
      FROM ${incomingCodes(seeds)}
     WHERE current.code = incoming.code
       AND (current.loinc, current.display_pt, current.category, current.value_type, current.ucum, current.decimals,
            current.min_plausible, current.max_plausible, current.answers, current.default_reference_low,
            current.default_reference_high, current.default_reference_text)
           IS DISTINCT FROM
           (incoming.loinc, incoming.display_pt, incoming.category, incoming.value_type, incoming.ucum, incoming.decimals,
            incoming.min_plausible, incoming.max_plausible, incoming.answers, incoming.default_reference_low,
            incoming.default_reference_high, incoming.default_reference_text)`);
}

/** Replaces the default ranges of the codes whose shipped ranges differ from the stored ones. */
async function syncRanges(
  tx: AppTransaction,
  seeds: readonly ObservationCodeSeed[],
): Promise<void> {
  const withRanges = seeds.filter((seed) => seed.referenceRanges !== undefined);
  if (withRanges.length === 0) {
    return;
  }
  await lockObservationCatalog(tx);
  const stored = await tx
    .select()
    .from(observationCodeReferenceRanges)
    .where(
      inArray(
        observationCodeReferenceRanges.code,
        withRanges.map((seed) => seed.code),
      ),
    );
  const storedKeys = new Map<string, string[]>();
  for (const row of stored) {
    const keys = storedKeys.get(row.code) ?? [];
    keys.push(
      rangeKey({
        biologicalSex: row.biologicalSex,
        ageFromDays: row.ageFromDays,
        ageToDays: row.ageToDays,
        low: row.referenceLow,
        high: row.referenceHigh,
        text: row.referenceText,
      }),
    );
    storedKeys.set(row.code, keys);
  }
  const changed = withRanges.filter(
    (seed) =>
      !sameKeys((seed.referenceRanges ?? []).map(rangeKey), storedKeys.get(seed.code) ?? []),
  );
  if (changed.length === 0) {
    return;
  }
  await tx.delete(observationCodeReferenceRanges).where(
    inArray(
      observationCodeReferenceRanges.code,
      changed.map((seed) => seed.code),
    ),
  );
  const rows = changed.flatMap((seed) =>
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

/** Inserts new panels, renames changed ones and replaces the members of panels whose list changed. */
async function syncPanels(
  tx: AppTransaction,
  panels: readonly ObservationPanelSeed[],
): Promise<void> {
  if (panels.length === 0) {
    return;
  }
  await lockObservationCatalog(tx);
  const incoming = sql`jsonb_to_recordset(${JSON.stringify(panels.map((panel) => ({ code: panel.code, display_pt: panel.displayPt })))}::jsonb)
    AS incoming(code varchar(40), display_pt varchar(200))`;
  await tx.execute(
    sql`INSERT INTO observation_panels (code, display_pt) SELECT code, display_pt FROM ${incoming} ON CONFLICT (code) DO NOTHING`,
  );
  await tx.execute(sql`
    UPDATE observation_panels AS current SET display_pt = incoming.display_pt FROM ${incoming}
     WHERE current.code = incoming.code AND current.display_pt IS DISTINCT FROM incoming.display_pt`);

  const stored = await tx
    .select()
    .from(observationPanelMembers)
    .where(
      inArray(
        observationPanelMembers.panelCode,
        panels.map((panel) => panel.code),
      ),
    )
    .orderBy(asc(observationPanelMembers.panelCode), asc(observationPanelMembers.position));
  const storedMembers = new Map<string, string[]>();
  for (const row of stored) {
    const members = storedMembers.get(row.panelCode) ?? [];
    members[row.position] = row.observationCode;
    storedMembers.set(row.panelCode, members);
  }
  const changed = panels.filter((panel) => {
    const members = storedMembers.get(panel.code) ?? [];
    return (
      members.length !== panel.members.length ||
      panel.members.some((code, position) => members[position] !== code)
    );
  });
  if (changed.length === 0) {
    return;
  }
  await tx.delete(observationPanelMembers).where(
    inArray(
      observationPanelMembers.panelCode,
      changed.map((panel) => panel.code),
    ),
  );
  await tx.insert(observationPanelMembers).values(
    changed.flatMap((panel) =>
      panel.members.map((observationCode, position) => ({
        panelCode: panel.code,
        observationCode,
        position,
      })),
    ),
  );
}

/**
 * Upserts the platform's observation codes into the global `observation_codes` catalog (spec 04,
 * D2), with their default reference ranges, and the lab panels (D4). The deploy bootstrap runs it
 * before the application opens: `observations.code` references the catalog. The repository is the
 * source of truth for every column but `is_active`, so a code or panel an operator deactivated stays
 * inactive. Never deletes a code or a panel; the ranges and members of a shipped code or panel are
 * replaced by the shipped ones when they differ. Only what changed is written (review N5), so a run
 * over an up-to-date catalog writes no row. A code observations already use never changes its value
 * type ({@link ObservationCodeValueTypeChangeError}): the insert trigger checked those rows against
 * the old one. One transaction. Returns how many codes it shipped.
 */
export async function syncObservationCodes(
  db: AppDatabase | AppTransaction,
  seeds: readonly ObservationCodeSeed[] = OBSERVATION_CODE_SEEDS,
  panels: readonly ObservationPanelSeed[] = seeds === OBSERVATION_CODE_SEEDS
    ? OBSERVATION_PANEL_SEEDS
    : [],
): Promise<number> {
  if (seeds.length === 0) {
    return 0;
  }
  await db.transaction(async (tx) => {
    await syncCodes(tx, seeds);
    await syncRanges(tx, seeds);
    await syncPanels(tx, panels);
  });
  return seeds.length;
}
