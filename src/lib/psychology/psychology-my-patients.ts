import { and, asc, count, desc, eq, gte } from "drizzle-orm";
import { encounters, patients, psychologyRecords } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { patientNameFilter } from "@/lib/patients/patient-name-filter";
import { withPsychologistScope } from "./psychologist-scope";

/** A patient of the psychologist's own sessions: identification and last session date only. */
export interface PsychologistPatientRow {
  readonly patientId: string;
  readonly fullName: string;
  readonly socialName: string | null;
  readonly birthDate: string;
  readonly lastSessionAt: Date;
}

export interface PsychologistPatientsFilter {
  readonly since: Date;
  readonly q: string | undefined;
  readonly limit: number;
  readonly offset: number;
}

/**
 * The patients of the psychologist's own psychology records since `filter.since`, latest session
 * first ("Meus pacientes", spec 07 ticket 01). Read inside her RLS scope, so no other
 * psychologist's session can count; no record content is read.
 */
export async function selectPsychologistPatients(
  tx: TenantTx,
  psychologistId: string,
  filter: PsychologistPatientsFilter,
): Promise<{ readonly rows: readonly PsychologistPatientRow[]; readonly total: number }> {
  return withPsychologistScope(tx, psychologistId, async (scoped) => {
    const latest = scoped.$with("latest_session").as(
      scoped
        .selectDistinctOn([psychologyRecords.patientId], {
          patientId: psychologyRecords.patientId,
          checkedInAt: encounters.checkedInAt,
        })
        .from(psychologyRecords)
        .innerJoin(encounters, eq(encounters.id, psychologyRecords.encounterId))
        .where(
          and(
            eq(psychologyRecords.psychologistId, psychologistId),
            gte(encounters.checkedInAt, filter.since),
          ),
        )
        .orderBy(psychologyRecords.patientId, desc(encounters.checkedInAt)),
    );
    const nameFilter = patientNameFilter(filter.q);
    const rows = await scoped
      .with(latest)
      .select({
        patientId: patients.id,
        fullName: patients.fullName,
        socialName: patients.socialName,
        birthDate: patients.birthDate,
        lastSessionAt: latest.checkedInAt,
      })
      .from(latest)
      .innerJoin(patients, eq(patients.id, latest.patientId))
      .where(nameFilter)
      .orderBy(desc(latest.checkedInAt), asc(patients.id))
      .limit(filter.limit)
      .offset(filter.offset);
    const [totalRow] = await scoped
      .with(latest)
      .select({ total: count() })
      .from(latest)
      .innerJoin(patients, eq(patients.id, latest.patientId))
      .where(nameFilter);
    return { rows, total: totalRow?.total ?? 0 };
  });
}
