import { or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { patients } from "@/db/schema";

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Patients whose civil or social name contains `term`, accents and case aside: both sides are
 * folded by `patient_name_fold` (migration 0066), as in the patient search, so "antonio" finds
 * "Antônio". No filter when `term` is absent.
 */
export function patientNameFilter(term: string | undefined): SQL | undefined {
  if (term === undefined) {
    return undefined;
  }
  const foldedPattern = sql`'%' || patient_name_fold(${escapeLikePattern(term)}) || '%'`;
  return or(
    sql`patient_name_fold(${patients.fullName}) LIKE ${foldedPattern}`,
    sql`patient_name_fold(${patients.socialName}) LIKE ${foldedPattern}`,
  );
}
