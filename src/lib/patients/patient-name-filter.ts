import { ilike, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { patients } from "@/db/schema";

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Patients whose civil or social name contains `term` (case-insensitive); none when absent. */
export function patientNameFilter(term: string | undefined): SQL | undefined {
  if (term === undefined) {
    return undefined;
  }
  const pattern = `%${escapeLikePattern(term)}%`;
  return or(ilike(patients.fullName, pattern), ilike(patients.socialName, pattern));
}
