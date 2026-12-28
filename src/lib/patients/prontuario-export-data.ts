import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  observationCodes,
  observations,
  patientAllergies,
  patientConditions,
  patientMedications,
  patients,
  professionals,
  specialties,
  users,
} from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { openPatientChart } from "@/lib/clinical/chart-access";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import type { ClinicBranding } from "@/lib/clinic/clinic-branding";
import { DOCUMENT_TITLE_PT } from "@/lib/documents/pdf-renderer";
import { patientIdParamSchema } from "./patient-schemas";
import { PatientNotFoundError } from "./patient-service";
import { loadExportAllergyReports } from "./prontuario-export-allergy-reports";
import type { ExportAllergyReportItem } from "./prontuario-export-allergy-reports";
import { loadExportExamOrders } from "./prontuario-export-exam-orders";
import type { ExportExamOrderItem } from "./prontuario-export-exam-orders";
import { loadExportRecordFiles } from "./prontuario-export-record-details";
import type { ExportRecordFile } from "./prontuario-export-record-details";

/**
 * Medical-only document types. `PSYCHOLOGY_DECLARATION` is strictly excluded
 * per CFP Res. 01/2009 & CFP Res. 06/2019 segregation invariants.
 */
export const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

export interface ExportProfessionalIdentity {
  readonly fullName: string;
  readonly signatureTitlePt: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqeNumber: string | null;
}

export interface ExportAddendumItem {
  readonly id: string;
  readonly clinicalRecordId: string;
  readonly reason: string;
  readonly content: string;
  readonly createdAt: Date;
  readonly author: ExportProfessionalIdentity;
}

export interface ExportSignedRecordItem {
  readonly id: string;
  readonly encounterId: string;
  readonly specialtyNamePt: string;
  readonly subjective: string | null;
  readonly objective: string | null;
  readonly assessment: string | null;
  readonly plan: string | null;
  readonly vitalSigns: Record<string, unknown> | null;
  readonly specialtyPayload: Record<string, unknown>;
  readonly files: readonly ExportRecordFile[];
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly signedAt: Date | null;
  readonly createdAt: Date;
  readonly contentHash: string | null;
  readonly professional: ExportProfessionalIdentity;
  readonly addendums: readonly ExportAddendumItem[];
}

export interface ExportDocumentSummaryItem {
  readonly id: string;
  readonly documentType: ClinicalDocumentType;
  readonly titlePt: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
  readonly professionalName: string;
  readonly councilLine: string;
}

export interface ExportObservationItem {
  readonly id: string;
  readonly encounterId: string | null;
  readonly clinicalRecordId: string | null;
  readonly examOrderId: string | null;
  readonly code: string;
  readonly loinc: string | null;
  readonly displayPt: string;
  readonly category: string;
  readonly value: number | null;
  readonly valueText: string | null;
  readonly valueCode: string | null;
  readonly valueDate: string | null;
  readonly unit: string;
  readonly referenceLow: number | null;
  readonly referenceHigh: number | null;
  readonly referenceText: string | null;
  readonly interpretation: string | null;
  readonly qualifier: string | null;
  readonly measuredAt: Date;
  readonly source: string;
}

export interface IntegralProntuarioSnapshot {
  readonly clinic: ClinicBranding;
  readonly patient: typeof patients.$inferSelect;
  readonly exportingDoctor: ExportProfessionalIdentity | null;
  readonly allergies: readonly (typeof patientAllergies.$inferSelect)[];
  readonly allergyReports: readonly ExportAllergyReportItem[];
  readonly conditions: readonly (typeof patientConditions.$inferSelect)[];
  readonly medications: readonly (typeof patientMedications.$inferSelect)[];
  readonly signedRecords: readonly ExportSignedRecordItem[];
  readonly observations: readonly ExportObservationItem[];
  readonly examOrders: readonly ExportExamOrderItem[];
  readonly documents: readonly ExportDocumentSummaryItem[];
}

export function resolveExportActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

export function isDoctorWithActiveCrm(actor: AuthActor): boolean {
  return actor.isActive !== false && hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
}

export function formatCouncilRegistration(
  councilType: string,
  councilNumber: string,
  councilUf: string,
): string {
  const typeUpper = councilType.trim().toUpperCase();
  const ufUpper = councilUf.trim().toUpperCase();
  const num = councilNumber.trim();
  if (typeUpper === "CRP" && ufUpper === "BA") {
    return num.startsWith("03/") ? `CRP-${num}` : `CRP-03/${num}`;
  }
  return `${typeUpper}-${ufUpper} ${num}`;
}

export function formatBahiaDateCompact(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}${m}${d}`;
}

function extractDocumentTitleFromPayload(
  documentType: ClinicalDocumentType,
  payload: Record<string, unknown>,
): string {
  const rawTitle = payload.title;
  if (typeof rawTitle === "string" && rawTitle.trim().length > 0) {
    return rawTitle.trim();
  }
  return DOCUMENT_TITLE_PT[documentType];
}

/**
 * Enforces active-CRM `DOCTOR`-only RBAC before exporting the integral medical record (PDF or JSON).
 * Records a fail-closed `ACCESS_DENIED` audit event when denied.
 */
export async function assertDoctorIntegralExportAccess(params: {
  readonly scope: TenantScope;
  readonly actor: AuthActor;
  readonly rawPatientId: string;
  readonly format: "pdf" | "json";
  readonly clientMeta?: RequestClientMetadata | undefined;
}): Promise<string> {
  const { scope, actor, rawPatientId, format, clientMeta } = params;
  const parsedPatientIdCheck = patientIdParamSchema.safeParse(rawPatientId);
  const safeAuditPatientId = parsedPatientIdCheck.success ? parsedPatientIdCheck.data : null;

  if (!isDoctorWithActiveCrm(actor)) {
    await scope.run((tx) =>
      recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveExportActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "patient_integral_record",
        resourceId: safeAuditPatientId,
        patientId: safeAuditPatientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          format,
          reason: `Only active-CRM DOCTOR may export integral medical record (${format.toUpperCase()})`,
        },
      }),
    );

    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "export",
      userMessagePtBr:
        "Acesso negado: apenas médicos com registro CRM ativo podem exportar a cópia integral do prontuário médico.",
    });
  }

  return patientIdParamSchema.parse(rawPatientId);
}

/**
 * Loads the complete medical-only snapshot for a patient inside an active clinic transaction.
 * Enforces `openPatientChart` and strictly excludes `psychology_records`,
 * `psychology_record_addendums`, draft clinical records, and `PSYCHOLOGY_DECLARATION` documents.
 */
export async function loadIntegralProntuarioSnapshot(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
  options?: { readonly includeObservations?: boolean },
): Promise<IntegralProntuarioSnapshot> {
  const [patient] = await tx.select().from(patients).where(eq(patients.id, patientId)).limit(1);
  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }
  const chart = await openPatientChart(tx, actor, patientId);
  const clinic = await getClinicBranding(tx);

  let exportingDoctor: ExportProfessionalIdentity | null = null;
  if (actor.professionalId !== null) {
    const [docRow] = await tx
      .select({
        fullName: users.fullName,
        signatureTitlePt: professionals.signatureTitlePt,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(professionals.id, actor.professionalId))
      .limit(1);

    if (docRow !== undefined) {
      exportingDoctor = docRow;
    }
  }

  const allergiesRows = await tx
    .select()
    .from(patientAllergies)
    .where(eq(patientAllergies.patientId, chart.patientId))
    .orderBy(asc(patientAllergies.status), desc(patientAllergies.recordedAt));
  const allergyReports = await loadExportAllergyReports(tx, chart.patientId);

  const conditionsRows = await tx
    .select()
    .from(patientConditions)
    .where(eq(patientConditions.patientId, chart.patientId))
    .orderBy(asc(patientConditions.clinicalStatus), desc(patientConditions.createdAt));

  const medicationsRows = await tx
    .select()
    .from(patientMedications)
    .where(eq(patientMedications.patientId, chart.patientId))
    .orderBy(desc(patientMedications.isActive), desc(patientMedications.createdAt));

  // Load ONLY SIGNED medical clinical_records (never drafts, never psychology_records)
  const signedRecordRows = await tx
    .select({
      id: clinicalRecords.id,
      encounterId: clinicalRecords.encounterId,
      specialtyPayload: clinicalRecords.specialtyPayload,
      specialtyNamePt: specialties.namePt,
      subjective: clinicalRecords.subjective,
      objective: clinicalRecords.objective,
      assessment: clinicalRecords.assessment,
      plan: clinicalRecords.plan,
      vitalSigns: clinicalRecords.vitalSigns,
      primaryCid10Code: clinicalRecords.primaryCid10Code,
      secondaryCid10Codes: clinicalRecords.secondaryCid10Codes,
      ciap2Codes: clinicalRecords.ciap2Codes,
      signedAt: clinicalRecords.signedAt,
      createdAt: clinicalRecords.createdAt,
      contentHash: clinicalRecords.contentHash,
      profFullName: users.fullName,
      profSignatureTitlePt: professionals.signatureTitlePt,
      profCouncilType: professionals.councilType,
      profCouncilNumber: professionals.councilNumber,
      profCouncilUf: professionals.councilUf,
      profRqeNumber: professionals.rqeNumber,
    })
    .from(clinicalRecords)
    .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
    .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(
      and(eq(clinicalRecords.patientId, chart.patientId), eq(clinicalRecords.status, "SIGNED")),
    )
    .orderBy(asc(clinicalRecords.signedAt), asc(clinicalRecords.createdAt));

  const signedRecordIds = signedRecordRows.map((r) => r.id);
  const filesByRecordId = await loadExportRecordFiles(tx, signedRecordRows);
  const addendumsByRecordId = new Map<string, ExportAddendumItem[]>();

  if (signedRecordIds.length > 0) {
    const addendumRows = await tx
      .select({
        id: clinicalRecordAddendums.id,
        clinicalRecordId: clinicalRecordAddendums.clinicalRecordId,
        reason: clinicalRecordAddendums.reason,
        content: clinicalRecordAddendums.content,
        createdAt: clinicalRecordAddendums.createdAt,
        authorFullName: users.fullName,
        authorSignatureTitlePt: professionals.signatureTitlePt,
        authorCouncilType: professionals.councilType,
        authorCouncilNumber: professionals.councilNumber,
        authorCouncilUf: professionals.councilUf,
        authorRqeNumber: professionals.rqeNumber,
      })
      .from(clinicalRecordAddendums)
      .innerJoin(professionals, eq(clinicalRecordAddendums.authorProfessionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(inArray(clinicalRecordAddendums.clinicalRecordId, signedRecordIds))
      .orderBy(asc(clinicalRecordAddendums.createdAt));

    for (const row of addendumRows) {
      const list = addendumsByRecordId.get(row.clinicalRecordId) ?? [];
      list.push({
        id: row.id,
        clinicalRecordId: row.clinicalRecordId,
        reason: row.reason,
        content: row.content,
        createdAt: row.createdAt,
        author: {
          fullName: row.authorFullName,
          signatureTitlePt: row.authorSignatureTitlePt,
          councilType: row.authorCouncilType,
          councilNumber: row.authorCouncilNumber,
          councilUf: row.authorCouncilUf,
          rqeNumber: row.authorRqeNumber,
        },
      });
      addendumsByRecordId.set(row.clinicalRecordId, list);
    }
  }

  const signedRecords: ExportSignedRecordItem[] = signedRecordRows.map((row) => ({
    id: row.id,
    encounterId: row.encounterId,
    specialtyNamePt: row.specialtyNamePt,
    subjective: row.subjective,
    objective: row.objective,
    assessment: row.assessment,
    plan: row.plan,
    vitalSigns: row.vitalSigns,
    specialtyPayload: row.specialtyPayload,
    files: filesByRecordId.get(row.id) ?? [],
    primaryCid10Code: row.primaryCid10Code,
    secondaryCid10Codes: row.secondaryCid10Codes,
    ciap2Codes: row.ciap2Codes,
    signedAt: row.signedAt,
    createdAt: row.createdAt,
    contentHash: row.contentHash,
    professional: {
      fullName: row.profFullName,
      signatureTitlePt: row.profSignatureTitlePt,
      councilType: row.profCouncilType,
      councilNumber: row.profCouncilNumber,
      councilUf: row.profCouncilUf,
      rqeNumber: row.profRqeNumber,
    },
    addendums: addendumsByRecordId.get(row.id) ?? [],
  }));

  let observationItems: ExportObservationItem[] = [];
  if (options?.includeObservations === true) {
    const obsRows = await tx
      .select({
        id: observations.id,
        encounterId: observations.encounterId,
        clinicalRecordId: observations.clinicalRecordId,
        examOrderId: observations.examOrderId,
        code: observations.code,
        loinc: observationCodes.loinc,
        displayPt: observationCodes.displayPt,
        category: observationCodes.category,
        value: observations.value,
        valueText: observations.valueText,
        valueCode: observations.valueCode,
        valueDate: observations.valueDate,
        unit: observations.unit,
        referenceLow: observations.referenceLow,
        referenceHigh: observations.referenceHigh,
        referenceText: observations.referenceText,
        interpretation: observations.interpretation,
        qualifier: observations.qualifier,
        measuredAt: observations.measuredAt,
        source: observations.source,
      })
      .from(observations)
      .innerJoin(observationCodes, eq(observations.code, observationCodes.code))
      .where(
        and(
          eq(observations.patientId, chart.patientId),
          sql`NOT EXISTS (
            SELECT 1 FROM observations AS sup
            WHERE sup.clinic_id = ${observations.clinicId}
              AND sup.supersedes_id = ${observations.id}
          )`,
          sql`num_nonnulls(${observations.value}, ${observations.valueText}, ${observations.valueCode}, ${observations.valueDate}) > 0`,
        ),
      )
      .orderBy(asc(observations.measuredAt), asc(observations.id));

    observationItems = obsRows;
  }

  const examOrderRows = await loadExportExamOrders(tx, chart.patientId);

  // Strictly exclude PSYCHOLOGY_DECLARATION documents (CFP Res. 01/2009 & 06/2019)
  const documentRows = await tx
    .select({
      id: clinicalDocuments.id,
      documentType: clinicalDocuments.documentType,
      payload: clinicalDocuments.payload,
      verificationCode: clinicalDocuments.verificationCode,
      issuedAt: clinicalDocuments.issuedAt,
      revokedAt: clinicalDocuments.revokedAt,
      revocationReason: clinicalDocuments.revocationReason,
      profFullName: users.fullName,
      profCouncilType: professionals.councilType,
      profCouncilNumber: professionals.councilNumber,
      profCouncilUf: professionals.councilUf,
    })
    .from(clinicalDocuments)
    .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(
      and(
        eq(clinicalDocuments.patientId, chart.patientId),
        inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]),
        ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"),
      ),
    )
    .orderBy(desc(clinicalDocuments.issuedAt));

  const medicalDocuments: ExportDocumentSummaryItem[] = documentRows.map((row) => ({
    id: row.id,
    documentType: row.documentType,
    titlePt: extractDocumentTitleFromPayload(row.documentType, row.payload),
    verificationCode: row.verificationCode,
    issuedAt: row.issuedAt,
    revokedAt: row.revokedAt,
    revocationReason: row.revocationReason,
    professionalName: row.profFullName,
    councilLine: formatCouncilRegistration(
      row.profCouncilType,
      row.profCouncilNumber,
      row.profCouncilUf,
    ),
  }));

  return {
    clinic,
    patient,
    exportingDoctor,
    allergies: allergiesRows,
    allergyReports,
    conditions: conditionsRows,
    medications: medicationsRows,
    signedRecords,
    observations: observationItems,
    examOrders: examOrderRows,
    documents: medicalDocuments,
  };
}
