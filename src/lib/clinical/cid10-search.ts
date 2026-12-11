import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import type { TenantScope } from "@/db/tenant-scope";
import { CID10_SEX_RESTRICTIONS } from "@/lib/catalogs/cid-ciap-catalog-file";
import type { Cid10SexRestriction } from "@/lib/catalogs/cid-ciap-catalog-file";

export interface Cid10CodeItem {
  readonly code: string;
  readonly descriptionPt: string;
  readonly category: string | null;
  /** The only sex the code applies to (DATASUS); the SOAP warns on a patient of the other. */
  readonly sexRestriction: Cid10SexRestriction | null;
}

/** Words of the query that count; more would only slow the search down. */
const MAX_QUERY_WORDS = 6;

const rowSchema = z.object({
  code: z.string(),
  description_pt: z.string(),
  category: z.string().nullable(),
  sex_restriction: z.enum(CID10_SEX_RESTRICTIONS).nullable(),
});

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * One query word matches a description or synonym (`AVC`, review I10) that contains it (`hiperten`, `dor`) or holds a word close
 * to it (`urinaria` ≈ `urinário`, trigram word similarity). Both sides go through
 * `clinical_search_fold`, so accents never matter.
 */
function wordMatches(word: string): SQL {
  return sql`(c.search_text LIKE '%' || clinical_search_fold(${escapeLikePattern(word)}) || '%'
    OR clinical_search_fold(${word}) <% c.search_text)`;
}

/**
 * The professional's CID-10 codes (principal and secondary) of their prontuários of the last 12
 * months, with how often each was used. Computed per search on `(clinic_id, professional_id,
 * created_at)`; no table of its own (spec 04, D9).
 */
function usageOf(scope: TenantScope, professionalId: string | null): SQL {
  if (professionalId === null) {
    return sql`(SELECT NULL::varchar AS code, 0::bigint AS uses WHERE FALSE)`;
  }
  return sql`(
    SELECT used.code, count(*) AS uses
      FROM clinical_records AS record
     CROSS JOIN LATERAL unnest(array_prepend(record.primary_cid10_code, record.secondary_cid10_codes)) AS used(code)
     WHERE record.clinic_id = ${scope.clinicId}
       AND record.professional_id = ${professionalId}
       AND record.created_at >= now() - interval '12 months'
       AND used.code IS NOT NULL
     GROUP BY used.code
  )`;
}

/**
 * Active CID-10 codes for the autocomplete (spec 04, D9). Order: the exact code (`N390` or
 * `N39.0`), then the professional's most used codes, then codes starting with what was typed, then
 * the best description matches. An empty query lists the most used codes first.
 */
export async function searchCid10Codes(
  scope: TenantScope,
  professionalId: string | null,
  query: string,
  limit: number,
): Promise<readonly Cid10CodeItem[]> {
  const words = query
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, MAX_QUERY_WORDS);
  const compactCode = query.toUpperCase().replace(/[.\s]/g, "");
  const descriptionMatch =
    words.length === 0 ? sql`TRUE` : sql.join(words.map(wordMatches), sql` AND `);
  const descriptionScore =
    words.length === 0
      ? sql`0::real`
      : sql.join(
          words.map((word) => sql`word_similarity(clinical_search_fold(${word}), c.search_text)`),
          sql` + `,
        );
  const codePrefix = sql`replace(c.code, '.', '') LIKE ${`${escapeLikePattern(compactCode)}%`}`;

  const result = await scope.run((tx) =>
    tx.execute(sql`
      SELECT c.code, c.description_pt, c.category, c.sex_restriction
        FROM cid10_codes AS c
        LEFT JOIN ${usageOf(scope, professionalId)} AS usage ON usage.code = c.code
       WHERE c.is_active
         AND ((${codePrefix}) OR (${descriptionMatch}))
       ORDER BY (replace(c.code, '.', '') = ${compactCode}) DESC,
                coalesce(usage.uses, 0) DESC,
                (${codePrefix}) DESC,
                (${descriptionScore}) DESC,
                c.code
       LIMIT ${limit}`),
  );

  return result.rows.map((raw) => {
    const row = rowSchema.parse(raw);
    return {
      code: row.code,
      descriptionPt: row.description_pt,
      category: row.category,
      sexRestriction: row.sex_restriction,
    };
  });
}
