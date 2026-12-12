import { and, asc, count, desc, eq, exists, gte, inArray, sql } from "drizzle-orm";
import {
  ciap2Codes,
  cid10Codes,
  clinicalRecords,
  encounters,
  patientAllergies,
  patients,
} from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  isDoctorWithCrm,
  isPsychologistWithCrp,
  resolveActorRole,
} from "@/lib/consents/consent-access";
import { selectPsychologistPatients } from "@/lib/psychology/psychology-my-patients";
import { patientDisplayName } from "./patient-display-name";
import { patientNameFilter } from "./patient-name-filter";
import { myPatientsQuerySchema } from "./my-patients-schemas";
import type { MyPatientDiagnosis, MyPatientsQuery } from "./my-patients-schemas";

const DAY_MS = 86_400_000;
/** Allergies that earn the row's warning: the ones the chart banner paints solid. */
const SEVERE_ALLERGY_LEVELS = ["SEVERE", "LIFE_THREATENING"] as const;

type MyPatientsDomain = "MEDICAL" | "PSYCHOLOGY";

interface MyPatientBase {
  readonly patientId: string;
  readonly displayName: string;
  readonly fullName: string;
  readonly birthDate: string;
  readonly lastVisitAt: Date;
}

export type MyPatientItem =
  | (MyPatientBase & {
      readonly domain: "MEDICAL";
      readonly diagnosis: MyPatientDiagnosis | null;
      readonly hasSevereAllergy: boolean;
    })
  | (MyPatientBase & { readonly domain: "PSYCHOLOGY" });

export interface MyPatientsPage {
  readonly domain: MyPatientsDomain;
  readonly items: readonly MyPatientItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

interface ListOwner {
  readonly domain: MyPatientsDomain;
  readonly professionalId: string;
}

/**
 * Whose patients the actor lists. A professional profile has one council: a CRP psychologist
 * gets her psychology patients, a CRM doctor his medical ones, never both (invariant 1).
 */
function resolveListOwner(actor: AuthActor): ListOwner {
  if (actor.professionalId !== null) {
    if (isPsychologistWithCrp(actor)) {
      return { domain: "PSYCHOLOGY", professionalId: actor.professionalId };
    }
    if (isDoctorWithCrm(actor)) {
      return { domain: "MEDICAL", professionalId: actor.professionalId };
    }
  }
  throw new AuthorizationError({
    actorId: actor.userId,
    resource: "patients",
    action: "read",
    userMessagePtBr: "Apenas médicos e psicólogos têm a lista de pacientes atendidos.",
  });
}

async function selectMedicalPatients(
  tx: TenantTx,
  professionalId: string,
  query: MyPatientsQuery,
  since: Date,
): Promise<{ readonly items: MyPatientItem[]; readonly total: number }> {
  // The doctor's latest prontuário per patient: prontuários are medical by definition, so a
  // psychology session never reaches this list.
  const latest = tx.$with("latest_record").as(
    tx
      .selectDistinctOn([clinicalRecords.patientId], {
        patientId: clinicalRecords.patientId,
        checkedInAt: encounters.checkedInAt,
        primaryCid10Code: clinicalRecords.primaryCid10Code,
        firstCiap2Code: sql<string | null>`${clinicalRecords.ciap2Codes}[1]`.as("first_ciap2_code"),
      })
      .from(clinicalRecords)
      .innerJoin(encounters, eq(encounters.id, clinicalRecords.encounterId))
      .where(
        and(eq(clinicalRecords.professionalId, professionalId), gte(encounters.checkedInAt, since)),
      )
      .orderBy(clinicalRecords.patientId, desc(encounters.checkedInAt)),
  );
  const nameFilter = patientNameFilter(query.q);
  const rows = await tx
    .with(latest)
    .select({
      patientId: patients.id,
      fullName: patients.fullName,
      socialName: patients.socialName,
      birthDate: patients.birthDate,
      lastVisitAt: latest.checkedInAt,
      cid10Code: latest.primaryCid10Code,
      cid10Description: cid10Codes.descriptionPt,
      ciap2Code: latest.firstCiap2Code,
      ciap2Description: ciap2Codes.descriptionPt,
      hasSevereAllergy: exists(
        tx
          .select({ id: patientAllergies.id })
          .from(patientAllergies)
          .where(
            and(
              eq(patientAllergies.patientId, patients.id),
              eq(patientAllergies.status, "ACTIVE"),
              inArray(patientAllergies.severity, SEVERE_ALLERGY_LEVELS),
            ),
          ),
      ).mapWith(Boolean),
    })
    .from(latest)
    .innerJoin(patients, eq(patients.id, latest.patientId))
    .leftJoin(cid10Codes, eq(cid10Codes.code, latest.primaryCid10Code))
    .leftJoin(ciap2Codes, eq(ciap2Codes.code, latest.firstCiap2Code))
    .where(nameFilter)
    .orderBy(desc(latest.checkedInAt), asc(patients.id))
    .limit(query.limit)
    .offset(query.offset);
  const [totalRow] = await tx
    .with(latest)
    .select({ total: count() })
    .from(latest)
    .innerJoin(patients, eq(patients.id, latest.patientId))
    .where(nameFilter);

  const items = rows.map((row): MyPatientItem => {
    let diagnosis: MyPatientDiagnosis | null = null;
    if (row.cid10Code !== null) {
      diagnosis = { system: "CID10", code: row.cid10Code, description: row.cid10Description ?? "" };
    } else if (row.ciap2Code !== null) {
      diagnosis = { system: "CIAP2", code: row.ciap2Code, description: row.ciap2Description ?? "" };
    }
    return {
      domain: "MEDICAL",
      patientId: row.patientId,
      displayName: patientDisplayName(row.fullName, row.socialName),
      fullName: row.fullName,
      birthDate: row.birthDate,
      lastVisitAt: row.lastVisitAt,
      diagnosis,
      hasSevereAllergy: row.hasSevereAllergy,
    };
  });
  return { items, total: totalRow?.total ?? 0 };
}

async function selectPsychologyPatients(
  tx: TenantTx,
  psychologistId: string,
  query: MyPatientsQuery,
  since: Date,
): Promise<{ readonly items: MyPatientItem[]; readonly total: number }> {
  const { rows, total } = await selectPsychologistPatients(tx, psychologistId, {
    since,
    q: query.q,
    limit: query.limit,
    offset: query.offset,
  });
  const items = rows.map((row): MyPatientItem => ({
    domain: "PSYCHOLOGY",
    patientId: row.patientId,
    displayName: patientDisplayName(row.fullName, row.socialName),
    fullName: row.fullName,
    birthDate: row.birthDate,
    lastVisitAt: row.lastSessionAt,
  }));
  return { items, total };
}

/**
 * "Meus pacientes" (spec 07, ticket 01): the patients the professional attended in the period,
 * latest visit first, one row each. A doctor's rows come from his own prontuários, with the last
 * diagnosis and a severe-allergy flag; a psychologist's from her own sessions, through the
 * isolated psychology repository, with no medical data. Audited like the patient search, as
 * `PATIENTS_LISTED` with counts only, in the same transaction as the read.
 */
export async function listMyPatients(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: Readonly<Record<string, string | undefined>>,
  clientMeta?: RequestClientMetadata,
  now: Date = new Date(),
): Promise<MyPatientsPage> {
  const owner = resolveListOwner(actor);
  const query = myPatientsQuerySchema.parse(rawQuery);
  const since = new Date(now.getTime() - query.period * DAY_MS);

  return scope.run(async (tx) => {
    const { items, total } =
      owner.domain === "MEDICAL"
        ? await selectMedicalPatients(tx, owner.professionalId, query, since)
        : await selectPsychologyPatients(tx, owner.professionalId, query, since);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENTS_LISTED",
      resourceType: "patient",
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        list: "MY_PATIENTS",
        domain: owner.domain,
        periodDays: query.period,
        resultCount: items.length,
        offset: query.offset,
        filtered: query.q !== undefined,
      },
    });

    return { domain: owner.domain, items, total, limit: query.limit, offset: query.offset };
  });
}
