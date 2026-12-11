import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import {
  clinicalRecordAddendums,
  clinicalRecords,
  professionals,
  specialties,
  users,
} from "@/db/schema";
import type { ClinicalRecord, ClinicalRecordAddendum } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { ClinicalRecordNotFoundError } from "./clinical-errors";
import type { SpecialtyPayload } from "./clinical-schemas";
import { parsePersistedSpecialtyPayload } from "./specialty-form-guard";

/**
 * Reads of medical records (spec 03, ticket 20): every read takes the {@link PatientChart} of the
 * record's patient, and returns that patient's records only.
 */

export interface ProfessionalSummary {
  readonly id: string;
  readonly fullName: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly signatureTitlePt: string;
}

export interface ClinicalRecordAddendumDetail extends ClinicalRecordAddendum {
  readonly author: ProfessionalSummary;
}

export interface ClinicalRecordDetail extends Omit<ClinicalRecord, "specialtyPayload"> {
  readonly specialtyPayload: SpecialtyPayload;
  readonly specialtyCode: string;
  readonly specialtyNamePt: string;
  readonly professional: ProfessionalSummary;
  readonly addendums: readonly ClinicalRecordAddendumDetail[];
}

/**
 * Opens the chart of a record's patient: 404 `ClinicalRecordNotFoundError` for a record the
 * clinic does not have, then the chart's own 403 without a basis.
 */
export async function openClinicalRecordChart(
  tx: TenantTx,
  actor: AuthActor,
  recordId: string,
): Promise<PatientChart> {
  const [record] = await tx
    .select({ patientId: clinicalRecords.patientId })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, recordId))
    .limit(1);
  if (record === undefined) {
    throw new ClinicalRecordNotFoundError(recordId);
  }
  return openPatientChart(tx, actor, record.patientId);
}

/** The records of the chart's patient that match `filter`, newest first, with their addendums. */
export async function hydrateClinicalRecords(
  dbOrTx: TenantTx,
  chart: PatientChart,
  filter: SQL | undefined,
  options?: { readonly limit?: number; readonly offset?: number },
): Promise<ClinicalRecordDetail[]> {
  const ofPatient = eq(clinicalRecords.patientId, chart.patientId);
  const baseQuery = dbOrTx
    .select({
      record: clinicalRecords,
      specialtyCode: specialties.code,
      specialtyNamePt: specialties.namePt,
      professionalId: professionals.id,
      professionalFullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(clinicalRecords)
    .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
    .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(filter === undefined ? ofPatient : and(ofPatient, filter))
    .orderBy(desc(clinicalRecords.createdAt));

  const rows =
    options?.limit !== undefined
      ? await baseQuery.limit(options.limit).offset(options.offset ?? 0)
      : await baseQuery;

  if (rows.length === 0) {
    return [];
  }

  const recordIds = rows.map((row) => row.record.id);
  const addendumRows = await dbOrTx
    .select({
      addendum: clinicalRecordAddendums,
      authorId: professionals.id,
      authorFullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(clinicalRecordAddendums)
    .innerJoin(professionals, eq(clinicalRecordAddendums.authorProfessionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(inArray(clinicalRecordAddendums.clinicalRecordId, recordIds))
    .orderBy(asc(clinicalRecordAddendums.createdAt));

  const addendumsByRecordId = new Map<string, ClinicalRecordAddendumDetail[]>();
  for (const row of addendumRows) {
    const detail: ClinicalRecordAddendumDetail = {
      ...row.addendum,
      author: {
        id: row.authorId,
        fullName: row.authorFullName,
        councilType: row.councilType,
        councilNumber: row.councilNumber,
        councilUf: row.councilUf,
        signatureTitlePt: row.signatureTitlePt,
      },
    };
    const existingList = addendumsByRecordId.get(row.addendum.clinicalRecordId);
    if (existingList !== undefined) {
      existingList.push(detail);
    } else {
      addendumsByRecordId.set(row.addendum.clinicalRecordId, [detail]);
    }
  }

  return rows.map((row) => {
    const validatedPayload = parsePersistedSpecialtyPayload(row.record.specialtyPayload);
    return {
      ...row.record,
      specialtyPayload: validatedPayload,
      specialtyCode: row.specialtyCode,
      specialtyNamePt: row.specialtyNamePt,
      professional: {
        id: row.professionalId,
        fullName: row.professionalFullName,
        councilType: row.councilType,
        councilNumber: row.councilNumber,
        councilUf: row.councilUf,
        signatureTitlePt: row.signatureTitlePt,
      },
      addendums: addendumsByRecordId.get(row.record.id) ?? [],
    };
  });
}
