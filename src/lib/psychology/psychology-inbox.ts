import { and, desc, eq } from "drizzle-orm";
import { encounters, patients, psychologyRecords } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { withPsychologistScope } from "./psychologist-scope";

/** An unsigned session of the psychologist, as the inbox may show it: ids, name and date only. */
export interface UnsignedPsychologySession {
  readonly encounterId: string;
  readonly patientId: string;
  readonly patientFullName: string;
  readonly patientSocialName: string | null;
  readonly encounterDate: Date;
}

/**
 * The psychologist's own `DRAFT` psychology records (spec 03, D6), read inside her RLS scope so no
 * other psychologist's session can appear. Returns no record content: the inbox only needs to
 * know that a session is still unsigned.
 */
export async function selectUnsignedPsychologySessions(
  tx: TenantTx,
  psychologistId: string,
): Promise<readonly UnsignedPsychologySession[]> {
  return withPsychologistScope(tx, psychologistId, (scoped) =>
    scoped
      .select({
        encounterId: psychologyRecords.encounterId,
        patientId: psychologyRecords.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        encounterDate: encounters.checkedInAt,
      })
      .from(psychologyRecords)
      .innerJoin(encounters, eq(encounters.id, psychologyRecords.encounterId))
      .innerJoin(patients, eq(patients.id, psychologyRecords.patientId))
      .where(
        and(
          eq(psychologyRecords.psychologistId, psychologistId),
          eq(psychologyRecords.status, "DRAFT"),
        ),
      )
      .orderBy(desc(encounters.checkedInAt)),
  );
}
