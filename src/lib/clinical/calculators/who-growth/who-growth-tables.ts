import { z } from "zod";
import type { Lms } from "./lms";
import standardsJson from "./who-child-growth-standards-2006.json";
import referenceJson from "./who-growth-reference-2007.json";

/**
 * WHO L, M and S tables, stored as data next to this module with their source and attribution:
 * - `who-child-growth-standards-2006.json`: WHO Child Growth Standards, one row per day of age,
 *   0 to 1856 days. Length (recumbent) up to 730 days, height (standing) from 731 days, and
 *   BMI built on the matching measure.
 * - `who-growth-reference-2007.json`: WHO Growth Reference 5–19 years, one row per month of age,
 *   61 to 228 months (weight-for-age only to 120 months; no head circumference).
 *
 * Both files are parsed once at import, so a malformed edit fails loudly instead of returning a
 * wrong percentile. Pending clinical validation (Dra. Adalfa).
 */

export type GrowthSex = "MALE" | "FEMALE";
export type GrowthReference = "WHO_CHILD_GROWTH_STANDARDS_2006" | "WHO_GROWTH_REFERENCE_2007";

const lmsRow = z.tuple([z.number().finite(), z.number().positive(), z.number().positive()]);
const lmsRows = z.array(lmsRow).min(2);
const provenance = {
  name: z.string().min(1),
  citation: z.string().min(1),
  attribution: z.string().min(1),
  sources: z.array(z.string().url()).min(1),
};

const standardsByIndicator = z.object({
  WEIGHT_FOR_AGE: lmsRows,
  LENGTH_HEIGHT_FOR_AGE: lmsRows,
  BMI_FOR_AGE: lmsRows,
  HEAD_CIRCUMFERENCE_FOR_AGE: lmsRows,
});
const standardsSchema = z.object({
  ...provenance,
  ageUnit: z.literal("DAY"),
  firstAge: z.literal(0),
  tables: z.object({ MALE: standardsByIndicator, FEMALE: standardsByIndicator }),
});

const referenceByIndicator = z.object({
  WEIGHT_FOR_AGE: lmsRows,
  LENGTH_HEIGHT_FOR_AGE: lmsRows,
  BMI_FOR_AGE: lmsRows,
});
const referenceSchema = z.object({
  ...provenance,
  ageUnit: z.literal("MONTH"),
  firstAge: z.literal(61),
  tables: z.object({ MALE: referenceByIndicator, FEMALE: referenceByIndicator }),
});

const STANDARDS = standardsSchema.parse(standardsJson);
const REFERENCE = referenceSchema.parse(referenceJson);

export type GrowthIndicator = keyof z.infer<typeof standardsByIndicator>;
type ReferenceIndicator = keyof z.infer<typeof referenceByIndicator>;

/** Average days per month used by WHO Anthro and AnthroPlus (365.25 / 12). */
export const DAYS_PER_MONTH = 30.4375;

/** Last day of age covered by the 2006 standards; the 2007 reference starts after it. */
export const LAST_STANDARDS_DAY = 1856;

export interface LmsAtAge {
  lms: Lms;
  reference: GrowthReference;
}

export type LmsLookup = { kind: "FOUND"; value: LmsAtAge } | { kind: "AGE_ABOVE_TABLE" };

function toLms(row: z.infer<typeof lmsRow>): Lms {
  return { l: row[0], m: row[1], s: row[2] };
}

function isReferenceIndicator(indicator: GrowthIndicator): indicator is ReferenceIndicator {
  return indicator !== "HEAD_CIRCUMFERENCE_FOR_AGE";
}

/**
 * L, M and S for a whole number of days of age (≥ 0). The 2006 standards are read by exact day;
 * the 2007 reference is interpolated linearly between its monthly rows, as WHO AnthroPlus does.
 * Never extrapolates: an age past the last row is `AGE_ABOVE_TABLE`.
 */
export function lmsAtAge(indicator: GrowthIndicator, sex: GrowthSex, ageDays: number): LmsLookup {
  if (ageDays <= LAST_STANDARDS_DAY) {
    const row = STANDARDS.tables[sex][indicator][ageDays];
    if (row === undefined) return { kind: "AGE_ABOVE_TABLE" };
    return {
      kind: "FOUND",
      value: { lms: toLms(row), reference: "WHO_CHILD_GROWTH_STANDARDS_2006" },
    };
  }
  if (!isReferenceIndicator(indicator)) return { kind: "AGE_ABOVE_TABLE" };

  const rows = REFERENCE.tables[sex][indicator];
  const offset = ageDays / DAYS_PER_MONTH - REFERENCE.firstAge;
  const lowIndex = Math.floor(offset);
  const fraction = offset - lowIndex;
  const low = rows[lowIndex];
  if (low === undefined) return { kind: "AGE_ABOVE_TABLE" };
  if (fraction === 0) {
    return { kind: "FOUND", value: { lms: toLms(low), reference: "WHO_GROWTH_REFERENCE_2007" } };
  }
  const high = rows[lowIndex + 1];
  if (high === undefined) return { kind: "AGE_ABOVE_TABLE" };
  const lerp = (a: number, b: number): number => a + fraction * (b - a);
  return {
    kind: "FOUND",
    value: {
      lms: { l: lerp(low[0], high[0]), m: lerp(low[1], high[1]), s: lerp(low[2], high[2]) },
      reference: "WHO_GROWTH_REFERENCE_2007",
    },
  };
}

/**
 * Last whole day of age `lmsAtAge` answers for: the last daily row of the 2006 standards, or the
 * last day before the 2007 reference's final monthly row would need extrapolating.
 */
export function lastTableAgeDays(indicator: GrowthIndicator, sex: GrowthSex): number {
  if (!isReferenceIndicator(indicator)) return STANDARDS.tables[sex][indicator].length - 1;
  const lastMonth = REFERENCE.firstAge + REFERENCE.tables[sex][indicator].length - 1;
  return Math.floor(lastMonth * DAYS_PER_MONTH);
}

/** Source and attribution notices of the stored tables, for display next to a growth chart. */
export const WHO_GROWTH_TABLE_SOURCES: ReadonlyArray<{
  name: string;
  citation: string;
  attribution: string;
}> = [
  { name: STANDARDS.name, citation: STANDARDS.citation, attribution: STANDARDS.attribution },
  { name: REFERENCE.name, citation: REFERENCE.citation, attribution: REFERENCE.attribution },
];
