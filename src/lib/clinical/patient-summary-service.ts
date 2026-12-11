import { and, count, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import {
  appointments,
  cid10Codes,
  clinicalRecords,
  encounters,
  examOrders,
  patientConditions,
  patients,
  professionals,
  psychologyRecords,
  specialties,
  users,
} from "@/db/schema";
import type { AppointmentType, BiologicalSex, ExamOrderStatus } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { formatAgeLabel } from "@/lib/patients/age-label";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { withPsychologistScope } from "@/lib/psychology/psychologist-scope";
import { loadVisitTriage } from "@/lib/triage/triage-read";
import type { VisitTriage } from "@/lib/triage/triage-read";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { selectCurrentMedications } from "./current-medications";
import { isCriticalInterpretation } from "./lab-critical-values";
import { isAbnormalInterpretation } from "./lab-result-interpretation";
import { selectObservationSeries } from "./observation-series-service";
import type { VitalSignCode, VitalSignSource } from "./vital-sign-codes";
import { selectLatestVitalSigns } from "./vital-signs-service";

const RECENT_PENDING_RESULTS = 5;

export interface PatientSummaryVisit {
  readonly appointmentType: AppointmentType;
  readonly receptionNote: string | null;
  /** Reception pre-triage of this encounter (spec 03, D3), or `null`. */
  readonly triage: VisitTriage | null;
}

export interface PatientSummaryMedical {
  readonly lastVisit: {
    readonly date: string;
    readonly specialtyName: string;
    readonly professionalName: string;
    readonly primaryCid10: { readonly code: string; readonly description: string } | null;
  } | null;
  readonly lastVitals: readonly {
    readonly code: VitalSignCode;
    readonly value: number;
    readonly unit: string;
    readonly measuredAt: string;
    readonly source: VitalSignSource;
  }[];
  readonly activeProblems: readonly {
    readonly id: string;
    /** The system of `code`: CID-10 when the problem has one, else CIAP-2; `null` without a code. */
    readonly codeSystem: "CID10" | "CIAP2" | null;
    readonly code: string | null;
    readonly description: string;
    readonly onsetDate: string | null;
    readonly notes: string | null;
  }[];
  readonly currentMedications: readonly {
    readonly id: string;
    readonly name: string;
    readonly dosage: string | null;
    readonly frequency: string | null;
    readonly stopsOn: string | null;
  }[];
  readonly pendingResults: {
    readonly awaitingResult: number;
    readonly awaitingReview: number;
    readonly recent: readonly {
      readonly examOrderId: string;
      readonly examName: string;
      readonly status: ExamOrderStatus;
      readonly resultDate: string | null;
      /** "Valores alterados": a current lab value of the order reads out of its range (spec 04, D3/D4). */
      readonly abnormalValues: boolean;
      /** "Valor crítico": a current lab value of the order is beyond a panic limit (ticket 21, L3). */
      readonly criticalValues: boolean;
    }[];
  };
}

/**
 * Everything the professional reads about the patient at the top of the workspace, in one request
 * (spec 03, D4). A doctor gets `medical`; a psychologist gets `psychology` and never `medical`.
 */
export interface PatientSummary {
  readonly patient: {
    readonly id: string;
    readonly displayName: string;
    readonly ageLabel: string;
    /** `AAAA-MM-DD`; the growth curves read the age from it (spec 04, D6). */
    readonly birthDate: string;
    readonly biologicalSex: BiologicalSex;
  };
  /** Only when the request names the encounter in progress. */
  readonly visit: PatientSummaryVisit | null;
  readonly medical: PatientSummaryMedical | null;
  readonly psychology: { readonly lastOwnSessionDate: string | null } | null;
}

export const patientSummaryOptionsSchema = z.object({
  encounterId: z.string().uuid("Identificador do atendimento inválido.").optional(),
});

export type PatientSummaryOptions = z.input<typeof patientSummaryOptionsSchema>;

type SummaryVariant = "MEDICAL" | "PSYCHOLOGY";

function summaryVariantOf(actor: AuthActor): SummaryVariant {
  if (canAccessResource(actor, "clinical_records", "read")) {
    return "MEDICAL";
  }
  if (hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP")) {
    return "PSYCHOLOGY";
  }
  throw new AuthorizationError({
    actorId: actor.userId,
    resource: "clinical_records",
    action: "read",
    userMessagePtBr: "Apenas médicos e psicólogos acessam o resumo do paciente.",
  });
}

async function loadVisit(
  tx: TenantTx,
  patientId: string,
  encounterId: string,
): Promise<PatientSummaryVisit> {
  const [row] = await tx
    .select({
      appointmentType: appointments.appointmentType,
      receptionNote: appointments.notesReception,
    })
    .from(encounters)
    .leftJoin(appointments, eq(encounters.appointmentId, appointments.id))
    .where(and(eq(encounters.id, encounterId), eq(encounters.patientId, patientId)))
    .limit(1);
  if (row === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }
  return {
    appointmentType: row.appointmentType ?? "WALK_IN",
    receptionNote: row.receptionNote,
    triage: await loadVisitTriage(tx, encounterId),
  };
}

async function loadLastMedicalVisit(
  tx: TenantTx,
  patientId: string,
  currentEncounterId: string | undefined,
): Promise<PatientSummaryMedical["lastVisit"]> {
  const [row] = await tx
    .select({
      signedAt: clinicalRecords.signedAt,
      specialtyName: specialties.namePt,
      professionalName: users.fullName,
      cid10Code: cid10Codes.code,
      cid10Description: cid10Codes.descriptionPt,
    })
    .from(clinicalRecords)
    .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
    .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .leftJoin(cid10Codes, eq(clinicalRecords.primaryCid10Code, cid10Codes.code))
    .where(
      and(
        eq(clinicalRecords.patientId, patientId),
        eq(clinicalRecords.status, "SIGNED"),
        eq(specialties.recordDomain, "MEDICAL"),
        ...(currentEncounterId === undefined
          ? []
          : [ne(clinicalRecords.encounterId, currentEncounterId)]),
      ),
    )
    .orderBy(desc(clinicalRecords.signedAt))
    .limit(1);
  if (row === undefined || row.signedAt === null) {
    return null;
  }
  return {
    date: row.signedAt.toISOString(),
    specialtyName: row.specialtyName,
    professionalName: row.professionalName,
    primaryCid10:
      row.cid10Code === null || row.cid10Description === null
        ? null
        : { code: row.cid10Code, description: row.cid10Description },
  };
}

/**
 * The exam orders with a current LAB value out of its range, and those with one beyond a panic
 * limit, read through the series (spec 04, D3; ticket 21, L3).
 */
async function selectFlaggedExamOrderIds(
  tx: TenantTx,
  chart: PatientChart,
): Promise<{ readonly abnormal: ReadonlySet<string>; readonly critical: ReadonlySet<string> }> {
  const series = await selectObservationSeries(tx, chart, { category: "LAB" });
  const points = series.flatMap((entry) => entry.points);
  const ordersWhere = (flagged: (point: (typeof points)[number]) => boolean): ReadonlySet<string> =>
    new Set(
      points.flatMap((point) =>
        point.examOrderId !== null && flagged(point) ? [point.examOrderId] : [],
      ),
    );
  return {
    abnormal: ordersWhere((point) => isAbnormalInterpretation(point.interpretation)),
    critical: ordersWhere((point) => isCriticalInterpretation(point.interpretation)),
  };
}

async function loadPendingResults(
  tx: TenantTx,
  chart: PatientChart,
): Promise<PatientSummaryMedical["pendingResults"]> {
  const { patientId } = chart;
  const open = and(
    eq(examOrders.patientId, patientId),
    inArray(examOrders.status, ["PENDING", "RESULT_RECEIVED"]),
  );
  const counts = await tx
    .select({ status: examOrders.status, total: count() })
    .from(examOrders)
    .where(open)
    .groupBy(examOrders.status);
  const recent = await tx
    .select({
      examOrderId: examOrders.id,
      examName: examOrders.examName,
      status: examOrders.status,
      resultDate: examOrders.resultDate,
    })
    .from(examOrders)
    .where(open)
    .orderBy(desc(examOrders.createdAt))
    .limit(RECENT_PENDING_RESULTS);
  const totalOf = (status: ExamOrderStatus): number =>
    counts.find((row) => row.status === status)?.total ?? 0;
  const { abnormal, critical } = await selectFlaggedExamOrderIds(tx, chart);
  return {
    awaitingResult: totalOf("PENDING"),
    awaitingReview: totalOf("RESULT_RECEIVED"),
    recent: recent.map((exam) => ({
      ...exam,
      abnormalValues: abnormal.has(exam.examOrderId),
      criticalValues: critical.has(exam.examOrderId),
    })),
  };
}

async function loadMedicalBranch(
  tx: TenantTx,
  chart: PatientChart,
  currentEncounterId: string | undefined,
): Promise<PatientSummaryMedical> {
  const { patientId } = chart;
  // One transaction client runs one query at a time, so these are awaited in order.
  const lastVisit = await loadLastMedicalVisit(tx, patientId, currentEncounterId);
  const vitals = await selectLatestVitalSigns(tx, chart);
  const problems = await tx
    .select({
      id: patientConditions.id,
      cid10Code: patientConditions.cid10Code,
      ciap2Code: patientConditions.ciap2Code,
      description: patientConditions.description,
      onsetDate: patientConditions.onsetDate,
      notes: patientConditions.notes,
    })
    .from(patientConditions)
    .where(
      and(
        eq(patientConditions.patientId, patientId),
        eq(patientConditions.clinicalStatus, "ACTIVE"),
      ),
    )
    .orderBy(desc(patientConditions.createdAt));
  const medications = await selectCurrentMedications(tx, patientId);
  const pendingResults = await loadPendingResults(tx, chart);
  return {
    lastVisit,
    lastVitals: vitals.map((vital) => ({ ...vital, measuredAt: vital.measuredAt.toISOString() })),
    activeProblems: problems.map(({ cid10Code, ciap2Code, ...problem }) => ({
      ...problem,
      codeSystem: cid10Code !== null ? "CID10" : ciap2Code !== null ? "CIAP2" : null,
      code: cid10Code ?? ciap2Code,
    })),
    currentMedications: medications.map((medication) => ({
      id: medication.id,
      name: medication.medicationName,
      dosage: medication.dosage,
      frequency: medication.frequency,
      stopsOn: medication.stoppedAt,
    })),
    pendingResults,
  };
}

/** The psychologist's own last signed session with the patient, read under her owner RLS scope. */
async function loadPsychologyBranch(
  tx: TenantTx,
  psychologistId: string,
  patientId: string,
  currentEncounterId: string | undefined,
): Promise<NonNullable<PatientSummary["psychology"]>> {
  return withPsychologistScope(tx, psychologistId, async (scoped) => {
    const [row] = await scoped
      .select({ signedAt: psychologyRecords.signedAt })
      .from(psychologyRecords)
      .where(
        and(
          eq(psychologyRecords.patientId, patientId),
          eq(psychologyRecords.psychologistId, psychologistId),
          eq(psychologyRecords.status, "SIGNED"),
          ...(currentEncounterId === undefined
            ? []
            : [ne(psychologyRecords.encounterId, currentEncounterId)]),
        ),
      )
      .orderBy(desc(psychologyRecords.signedAt))
      .limit(1);
    return { lastOwnSessionDate: row?.signedAt?.toISOString() ?? null };
  });
}

/**
 * The patient summary of the workspace header (spec 03, D4). Requires chart access (today's
 * assigned encounter or a reasoned grant, `resolveChartAccess`); ADMIN and SECRETARY get 403, a
 * patient of another clinic 404. Audits `PATIENT_SUMMARY_VIEWED` once, with ids and codes only.
 */
export async function getPatientSummary(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawOptions: PatientSummaryOptions = {},
  clientMeta?: RequestClientMetadata,
): Promise<PatientSummary> {
  const variant = summaryVariantOf(actor);
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const { encounterId } = patientSummaryOptionsSchema.parse(rawOptions);

  return scope.run(async (tx) => {
    // 404 for a patient the clinic does not have, then 403 without a basis (review N6).
    const chart = await openPatientChart(tx, actor, patientId);
    const [patient] = await tx
      .select({
        id: patients.id,
        fullName: patients.fullName,
        socialName: patients.socialName,
        birthDate: patients.birthDate,
        biologicalSex: patients.biologicalSex,
      })
      .from(patients)
      .where(eq(patients.id, chart.patientId))
      .limit(1);
    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }
    const visit = encounterId === undefined ? null : await loadVisit(tx, patientId, encounterId);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
      action: "PATIENT_SUMMARY_VIEWED",
      resourceType: "patient",
      resourceId: patientId,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { ...chartAccessAuditMetadata(chart), variant },
    });

    const socialName = patient.socialName?.trim() ?? "";
    return {
      patient: {
        id: patient.id,
        displayName: socialName.length > 0 ? socialName : patient.fullName,
        ageLabel: formatAgeLabel(patient.birthDate),
        birthDate: patient.birthDate,
        biologicalSex: patient.biologicalSex,
      },
      visit,
      medical: variant === "MEDICAL" ? await loadMedicalBranch(tx, chart, encounterId) : null,
      psychology:
        variant === "PSYCHOLOGY" && actor.professionalId !== null
          ? await loadPsychologyBranch(tx, actor.professionalId, patientId, encounterId)
          : null,
    };
  });
}
