import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type {
  CidCiapCatalogFile,
  Cid10CatalogEntry,
  Ciap2CatalogEntry,
} from "@/lib/catalogs/cid-ciap-catalog-file";
import type { AppTransaction } from "./index";

/** What one catalog sync changed in `cid10_codes`. A second run with the same file changes nothing. */
export interface Cid10SyncResult {
  readonly inserted: number;
  readonly updated: number;
  readonly retired: number;
}

export interface ReferenceCatalogSyncResult {
  readonly cid10: Cid10SyncResult;
  readonly ciap2Inserted: number;
}

/** The catalog's rows as one JSON parameter, read back with `jsonb_to_recordset`. */
function incomingCid10(entries: readonly Cid10CatalogEntry[]): SQL {
  const rows = entries.map((entry) => ({
    code: entry.code,
    description_pt: entry.descriptionPt,
    category: entry.category,
    sex_restriction: entry.sexRestriction ?? null,
    is_active: entry.active !== false,
    synonyms: entry.synonyms ?? [],
  }));
  return sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
    AS incoming(code varchar(10), description_pt text, category varchar(10), sex_restriction biological_sex, is_active boolean, synonyms text[])`;
}

/**
 * Brings `cid10_codes` in line with the bundled catalog (spec 04, D9): inserts new codes, updates
 * the description, category, sex restriction, activity and search synonyms (review I10) of changed ones, and deactivates the codes
 * the catalog no longer lists. It never deletes: records cite codes through FKs. Only rows that
 * change are written (and locked), so a run over an up-to-date table takes no row lock.
 *
 * Unlike the observation codes, the file decides `is_active` too (review N6): CID-10 is the official
 * DATASUS table, the same in every environment, and the file can retire a code itself
 * (`active: false`). A code deactivated only in one database would drift from the others, so the
 * next deploy restores the file's state; retire a code in the file instead.
 */
export async function syncCid10Catalog(
  tx: AppTransaction,
  entries: readonly Cid10CatalogEntry[],
): Promise<Cid10SyncResult> {
  // Two deploys syncing at once run one after the other, so the later one compares against what
  // the earlier one committed (a code one drops and the other lists ends as the later one says).
  // Global, and never taken together with a clinic lock (src/db/row-locks.ts).
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('reference-catalog-sync:cid10', 0))`,
  );
  const inserted = await tx.execute(sql`
    INSERT INTO cid10_codes (code, description_pt, category, sex_restriction, is_active, synonyms)
    SELECT code, description_pt, category, sex_restriction, is_active, synonyms FROM ${incomingCid10(entries)}
    ON CONFLICT (code) DO NOTHING`);
  const updated = await tx.execute(sql`
    UPDATE cid10_codes AS current
       SET description_pt = incoming.description_pt,
           category = incoming.category,
           sex_restriction = incoming.sex_restriction,
           is_active = incoming.is_active,
           synonyms = incoming.synonyms
      FROM ${incomingCid10(entries)}
     WHERE current.code = incoming.code
       AND (current.description_pt, current.category, current.sex_restriction, current.is_active, current.synonyms)
           IS DISTINCT FROM (incoming.description_pt, incoming.category, incoming.sex_restriction, incoming.is_active, incoming.synonyms)`);
  const retired = await tx.execute(sql`
    UPDATE cid10_codes SET is_active = FALSE
     WHERE is_active
       AND NOT EXISTS (SELECT 1 FROM ${incomingCid10(entries)} WHERE incoming.code = cid10_codes.code)`);
  const result = {
    inserted: inserted.rowCount ?? 0,
    updated: updated.rowCount ?? 0,
    retired: retired.rowCount ?? 0,
  };
  if (result.inserted + result.updated + result.retired > 0) {
    // Fresh statistics, so the planner picks the search indexes right after a catalog load.
    await tx.execute(sql`ANALYZE cid10_codes`);
  }
  return result;
}

/** CIAP-2 is only ever added to (spec 04 leaves it unchanged, OD2). */
async function insertCiap2Catalog(
  tx: AppTransaction,
  entries: readonly Ciap2CatalogEntry[],
): Promise<number> {
  const rows = entries.map((entry) => ({
    code: entry.code,
    description_pt: entry.descriptionPt,
    chapter: entry.chapter,
    component: entry.component,
  }));
  const result = await tx.execute(sql`
    INSERT INTO ciap2_codes (code, description_pt, chapter, component, is_active)
    SELECT code, description_pt, chapter, component, TRUE
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS incoming(code varchar(10), description_pt text, chapter char(1), component smallint)
    ON CONFLICT (code) DO NOTHING`);
  return result.rowCount ?? 0;
}

/** CID-10 and CIAP-2 reference catalogs (global, read-only for the app), from the bundled file. */
export async function syncReferenceCatalogs(
  tx: AppTransaction,
  catalog: CidCiapCatalogFile,
): Promise<ReferenceCatalogSyncResult> {
  const cid10 = await syncCid10Catalog(tx, catalog.cid10);
  const ciap2Inserted = await insertCiap2Catalog(tx, catalog.ciap2);
  return { cid10, ciap2Inserted };
}
