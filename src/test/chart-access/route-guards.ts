import { randomUUID } from "node:crypto";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { downloadAttachment, listAttachments, uploadAttachment } from "@/lib/attachments/attachment-service";
import type { LocalFilesystemAttachmentStorage } from "@/lib/attachments/attachment-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createPatientAllergy, listPatientAllergies, updatePatientAllergy } from "@/lib/clinical/allergies-service";
import { reviewAllergyReport } from "@/lib/clinical/allergy-report-service";
import { convertClinicalRecordForm } from "@/lib/clinical/clinical-record-form-conversion";
import {
  addClinicalRecordAddendum,
  createClinicalRecord,
  getClinicalRecordById,
  listClinicalRecords,
  signClinicalRecord,
  updateClinicalRecord,
} from "@/lib/clinical/clinical-service";
import { createPatientCondition, listPatientConditions, updatePatientCondition } from "@/lib/clinical/conditions-service";
import { getCopyForwardSource } from "@/lib/clinical/copy-forward-service";
import { createExamOrder, listExamOrders, updateExamOrder } from "@/lib/clinical/exam-orders-service";
import { openExamResultForReview } from "@/lib/clinical/exam-result-review-access";
import {
  getExamResultEntry,
  getExternalExamResultTemplate,
  recordExamResultValues,
  recordExternalExamResult,
} from "@/lib/clinical/exam-result-values-service";
import { openOwnDraftForCompletion } from "@/lib/home/unsigned-draft-access";
import {
  createPatientMedication,
  listPatientMedications,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { promoteRecordCodeToProblem } from "@/lib/clinical/promote-condition-service";
import { listObservationSeries } from "@/lib/clinical/observation-series-service";
import { listLatestVitalSigns } from "@/lib/clinical/vital-signs-service";
import { reissueConsentTerm } from "@/lib/consents/consent-reissue";
import { createConsentTerm, listPatientConsents, renderConsentTermPdf } from "@/lib/consents/consent-service";
import { getTcleTemplate } from "@/lib/consents/tcle-templates";
import {
  createClinicalDocument,
  downloadClinicalDocumentPdf,
  listClinicalDocuments,
  revokeClinicalDocument,
} from "@/lib/documents/document-service";
import { issuePrescriptions } from "@/lib/documents/prescription-batch-issuance";
import { createDocumentShareLink } from "@/lib/documents/share-service";
import { closeEncounter } from "@/lib/encounters/close-encounter-service";
import { recordImmunotherapyDose, recordImmunotherapyReaction } from "@/lib/immunotherapy/immunotherapy-dose-service";
import { getEncounterImmunotherapy } from "@/lib/immunotherapy/immunotherapy-observations-service";
import {
  listImmunotherapyCourses,
  startImmunotherapyCourse,
  updateImmunotherapyCourse,
} from "@/lib/immunotherapy/immunotherapy-service";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import { getEncounterTriage, recordTriage } from "@/lib/triage/triage-service";

/**
 * How every `src/app/api/v1` route method guards a patient's clinical data (spec 03, ticket 20).
 * `route-coverage.test.ts` fails for a route method missing here, so a new route is classified
 * before it ships; `route-guards.integration.test.ts` runs every `chart` probe as the patient's
 * own doctor whose access has lapsed (403 `CHART_ACCESS_REASON_REQUIRED`, audited) and again
 * after a reasoned grant (the operation goes through).
 */

export const PROBE_META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-chart-route-probe" };

/** A patient whose every clinical row was written by `doctor`, whose encounters are not today's. */
export interface ChartProbeWorld {
  readonly scope: TenantScope;
  readonly doctor: AuthActor;
  readonly patientId: string;
  /** The doctor's encounter with a draft Clínica Geral record (`recordId`). */
  readonly encounterId: string;
  readonly recordId: string;
  /** The doctor's encounter that has no record yet. */
  readonly encounterWithoutRecordId: string;
  readonly allergyId: string;
  /** A pending allergy the patient reported at pre-registration. */
  readonly allergyReportId: string;
  readonly conditionId: string;
  readonly medicationId: string;
  readonly examOrderId: string;
  readonly documentId: string;
  readonly attachmentId: string;
  readonly consentTermId: string;
  /** The doctor's immunotherapy course of the patient, with one dose still without a reaction. */
  readonly immunotherapyCourseId: string;
  readonly immunotherapyDoseId: string;
  readonly documentStore: ImmutableObjectStore;
  readonly attachmentStorage: LocalFilesystemAttachmentStorage;
}

export interface ChartProbe {
  readonly scenario: string;
  /**
   * With a grant: `resolves`, or `passesGate` when the fixture cannot meet a later domain rule and
   * the operation is refused by it (409/422), after the chart opened.
   */
  readonly withAccess: "resolves" | "passesGate";
  run(world: ChartProbeWorld): Promise<unknown>;
}

export type RouteGuard =
  | { readonly guard: "chart"; readonly probes: readonly ChartProbe[] }
  | { readonly guard: "exempt"; readonly reason: string };

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function chart(...probes: ChartProbe[]): RouteGuard {
  return { guard: "chart", probes };
}

function exempt(reason: string): RouteGuard {
  return { guard: "exempt", reason };
}

const NO_PATIENT_DATA = "no patient clinical data";
const ADMIN_ONLY = "clinic administration (ADMIN), no clinical content";
const PSYCHOLOGY = "psychology record: CRP owner rule and its own RLS (ticket 09 gave the patient list chart access)";
const SCHEDULING = "scheduling and queue metadata, role- and owner-scoped; no clinical content";
const INBOX = "metadata of the actor's own pending items (ids, display name, dates); no clinical text (ticket 10)";

const CONSENT_TEMPLATE = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");

/**
 * Every route method, in the order the integration suite runs the probes (later probes may
 * depend on earlier ones: sign before the addendum, share before the revocation).
 */
export const API_ROUTE_GUARDS: Readonly<Record<string, RouteGuard>> = {
  "GET /api/v1/admin/audit-logs": exempt("audit console: ADMIN, or a clinician's own events only"),
  "GET /api/v1/admin/invitations": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/invitations/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/reports/daily": exempt("aggregate counts for ADMIN, no patient rows"),
  "DELETE /api/v1/admin/rooms/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/rooms/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/settings": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/settings": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/specialties": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/specialties/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/specialties/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/users": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/users": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/users/[id]/mfa-reset": exempt(ADMIN_ONLY),
  "GET /api/v1/agenda": exempt("the actor's own appointments: scheduling metadata and a triage flag, no clinical content"),
  "GET /api/v1/appointments": exempt(SCHEDULING),
  "POST /api/v1/appointments": exempt(SCHEDULING),
  "PATCH /api/v1/appointments/[id]": exempt(SCHEDULING),
  "GET /api/v1/appointments/slots": exempt(SCHEDULING),
  "GET /api/v1/catalog/autocomplete": exempt(NO_PATIENT_DATA),
  "GET /api/v1/catalog/codes": exempt(NO_PATIENT_DATA),
  "GET /api/v1/clinic/catalog": exempt(NO_PATIENT_DATA),
  "GET /api/v1/encounters": exempt(SCHEDULING),
  "POST /api/v1/encounters": exempt(SCHEDULING),
  "POST /api/v1/encounters/[id]/close": chart({
    scenario: "signs and finishes the doctor's own encounter (refused afterwards: stale version)",
    withAccess: "passesGate",
    run: (w) =>
      closeEncounter(
        w.scope,
        w.doctor,
        w.encounterId,
        {
          recordExpectedUpdatedAt: new Date(0).toISOString(),
          encounterVersion: 1_000_000,
          followUp: null,
          promotePrimaryCid: false,
          callNext: false,
        },
        PROBE_META,
      ),
  }),
  "POST /api/v1/encounters/[id]/reassign": exempt(SCHEDULING),
  "POST /api/v1/encounters/[id]/transition": exempt(SCHEDULING),
  // Outside the reception window (an encounter of another day, or a started one) only.
  "GET /api/v1/encounters/[id]/triage": chart({
    scenario: "reads the triage of an encounter of another day",
    withAccess: "resolves",
    run: (w) => getEncounterTriage(w.scope, w.doctor, w.encounterId, PROBE_META),
  }),
  "PUT /api/v1/encounters/[id]/triage": chart({
    scenario: "records the triage of a still waiting encounter of another day",
    withAccess: "resolves",
    run: (w) =>
      recordTriage(w.scope, w.doctor, w.encounterWithoutRecordId, { chiefComplaint: "Sonda de acesso." }, PROBE_META),
  }),
  "GET /api/v1/encounters/[id]/immunotherapy": chart({
    scenario: "reads the immunotherapy of the doctor's own encounter for the close",
    withAccess: "resolves",
    run: (w) => getEncounterImmunotherapy(w.scope, w.doctor, w.encounterId, PROBE_META),
  }),
  "GET /api/v1/encounters/stream": exempt(SCHEDULING),
  "GET /api/v1/finance/payments": exempt("billing, reception and ADMIN; no clinical content"),
  "POST /api/v1/finance/payments": exempt("billing, reception and ADMIN; no clinical content"),
  "PATCH /api/v1/finance/payments/[id]": exempt("billing, reception and ADMIN; no clinical content"),
  "GET /api/v1/finance/payments/[id]/receipt": exempt("billing receipt; no clinical content"),
  "GET /api/v1/finance/prices": exempt(NO_PATIENT_DATA),
  "POST /api/v1/finance/prices": exempt(NO_PATIENT_DATA),
  "GET /api/v1/immunotherapy/observations": exempt(
    "the actor's own doses of today awaiting a reaction: ids, display name and times; no clinical text",
  ),
  "GET /api/v1/patients/[id]/immunotherapy-courses": chart({
    scenario: "lists the patient's immunotherapy courses",
    withAccess: "resolves",
    run: (w) => listImmunotherapyCourses(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "POST /api/v1/patients/[id]/immunotherapy-courses": chart({
    scenario: "starts an immunotherapy course",
    withAccess: "resolves",
    run: (w) =>
      startImmunotherapyCourse(
        w.scope,
        w.doctor,
        w.patientId,
        { allergens: "Ácaros", manufacturer: "Sonda", lotNumber: "S-1", concentration: "1:100", phase: "INDUCTION", intervalDays: 7 },
        PROBE_META,
      ),
  }),
  "PATCH /api/v1/immunotherapy-courses/[id]": chart({
    scenario: "changes the course (refused afterwards: stale version)",
    withAccess: "passesGate",
    run: (w) =>
      updateImmunotherapyCourse(
        w.scope,
        w.doctor,
        w.immunotherapyCourseId,
        { expectedUpdatedAt: new Date(0).toISOString(), lotNumber: "S-2" },
        PROBE_META,
      ),
  }),
  "POST /api/v1/immunotherapy-courses/[id]/doses": chart({
    scenario: "records a dose (refused afterwards: the encounter is not in consultation)",
    withAccess: "passesGate",
    run: (w) =>
      recordImmunotherapyDose(
        w.scope,
        w.doctor,
        w.immunotherapyCourseId,
        { encounterId: w.encounterWithoutRecordId, doseMl: 0.1, arm: "RIGHT" },
        PROBE_META,
      ),
  }),
  "POST /api/v1/immunotherapy-doses/[id]/reaction": chart({
    scenario: "records the reaction to a dose",
    withAccess: "resolves",
    run: (w) => recordImmunotherapyReaction(w.scope, w.doctor, w.immunotherapyDoseId, { grade: "NONE" }, PROBE_META),
  }),
  "GET /api/v1/inbox": exempt(INBOX),
  "GET /api/v1/inbox/count": exempt(INBOX),
  "GET /api/v1/onboarding-links": exempt("reception pre-registration links"),
  "POST /api/v1/onboarding-links": exempt("reception pre-registration links"),
  "GET /api/v1/painel/calls": exempt("TV call panel: display name and room only"),
  "GET /api/v1/patients": exempt("patient search: registration data, audited PATIENTS_LISTED"),
  "POST /api/v1/patients": exempt("patient registration by reception"),
  "GET /api/v1/patients/[id]": exempt(
    "registration data; its active allergies are included only with the chart open (resolveChartAccess)",
  ),
  "PATCH /api/v1/patients/[id]": exempt("registration data by reception"),
  "GET /api/v1/patients/[id]/chart-access": exempt("the chart access status itself, no chart content"),
  "POST /api/v1/patients/[id]/chart-access": exempt("grants chart access with an audited reason (ticket 09)"),
  "GET /api/v1/patients/[id]/psychology-records": exempt(PSYCHOLOGY),
  "POST /api/v1/patients/[id]/psychology-records": exempt(PSYCHOLOGY),
  "GET /api/v1/psychology-records/[id]": exempt(PSYCHOLOGY),
  "PATCH /api/v1/psychology-records/[id]": exempt(PSYCHOLOGY),
  "POST /api/v1/psychology-records/[id]/addendums": exempt(PSYCHOLOGY),
  "POST /api/v1/psychology-records/[id]/sign": exempt(PSYCHOLOGY),
  "GET /api/v1/psychology-records/carry-over": exempt(PSYCHOLOGY),
  "GET /api/v1/referrals": exempt(
    "referral queue for reception; notes reach author, target or a physician with the chart open, audited",
  ),
  "POST /api/v1/referrals": exempt("created by the professional from their own encounter"),
  "PATCH /api/v1/referrals/[id]": exempt("reception resolves the referral; no clinical content"),
  "GET /api/v1/schedule-blocks": exempt(SCHEDULING),
  "POST /api/v1/schedule-blocks": exempt(SCHEDULING),
  "DELETE /api/v1/schedule-blocks/[id]": exempt(SCHEDULING),
  "GET /api/v1/schedules": exempt(SCHEDULING),
  "POST /api/v1/schedules": exempt(SCHEDULING),
  "DELETE /api/v1/schedules/[id]": exempt(SCHEDULING),
  "GET /api/v1/templates": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates": exempt(NO_PATIENT_DATA),
  "DELETE /api/v1/templates/[id]": exempt(NO_PATIENT_DATA),
  "PATCH /api/v1/templates/[id]": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates/[id]/duplicate": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates/[id]/share": exempt(NO_PATIENT_DATA),
  "GET /api/v1/tv-devices": exempt(ADMIN_ONLY),
  "POST /api/v1/tv-devices": exempt(ADMIN_ONLY),
  "DELETE /api/v1/tv-devices/[id]": exempt(ADMIN_ONLY),

  "GET /api/v1/patients/[id]/summary": chart({
    scenario: "reads the patient summary",
    withAccess: "resolves",
    run: (w) => getPatientSummary(w.scope, w.doctor, w.patientId, {}, PROBE_META),
  }),
  "GET /api/v1/clinical-records": chart(
    {
      scenario: "lists the patient's records",
      withAccess: "resolves",
      run: (w) => listClinicalRecords(w.scope, w.doctor, { patientId: w.patientId }, PROBE_META),
    },
    {
      scenario: "lists the records of the doctor's own encounter",
      withAccess: "resolves",
      run: (w) => listClinicalRecords(w.scope, w.doctor, { encounterId: w.encounterId }, PROBE_META),
    },
  ),
  "POST /api/v1/clinical-records": chart({
    scenario: "writes a record on the doctor's own encounter",
    withAccess: "resolves",
    run: (w) =>
      createClinicalRecord(
        w.scope,
        w.doctor,
        { encounterId: w.encounterWithoutRecordId, specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 } },
        PROBE_META,
      ),
  }),
  "GET /api/v1/clinical-records/[id]": chart({
    scenario: "reads one record",
    withAccess: "resolves",
    run: (w) => getClinicalRecordById(w.scope, w.doctor, w.recordId, PROBE_META),
  }),
  "PATCH /api/v1/clinical-records/[id]": chart({
    scenario: "edits the doctor's own draft",
    withAccess: "resolves",
    run: (w) => updateClinicalRecord(w.scope, w.doctor, w.recordId, { subjective: "Sonda de acesso." }, PROBE_META),
  }),
  "POST /api/v1/clinical-records/[id]/sign": chart({
    scenario: "signs the doctor's own draft",
    withAccess: "resolves",
    run: (w) => signClinicalRecord(w.scope, w.doctor, w.recordId, PROBE_META),
  }),
  "POST /api/v1/clinical-records/[id]/addendums": chart({
    scenario: "adds an addendum to the signed record",
    withAccess: "resolves",
    run: (w) =>
      addClinicalRecordAddendum(
        w.scope,
        w.doctor,
        w.recordId,
        { reason: "Correção", content: "Adendo da sonda de acesso." },
        PROBE_META,
      ),
  }),
  "POST /api/v1/clinical-records/[id]/convert-form": chart({
    scenario: "converts the record's form (refused afterwards: it is signed)",
    withAccess: "passesGate",
    run: (w) => convertClinicalRecordForm(w.scope, w.doctor, w.recordId, PROBE_META),
  }),
  "GET /api/v1/clinical-records/[id]/copy-forward-source": chart({
    scenario: "reads the copy-forward source of the record",
    withAccess: "resolves",
    run: (w) => getCopyForwardSource(w.scope, w.doctor, w.recordId, PROBE_META),
  }),
  "POST /api/v1/clinical-records/[id]/promote-code": chart({
    scenario: "promotes a code of the record (refused afterwards: the code is not in the catalog)",
    withAccess: "passesGate",
    run: (w) => promoteRecordCodeToProblem(w.scope, w.doctor, w.recordId, { system: "CID10", code: "Z999" }, PROBE_META),
  }),
  "GET /api/v1/patients/[id]/allergies": chart({
    scenario: "lists allergies",
    withAccess: "resolves",
    run: (w) => listPatientAllergies(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "POST /api/v1/patients/[id]/allergies": chart({
    scenario: "records an allergy",
    withAccess: "resolves",
    run: (w) =>
      createPatientAllergy(
        w.scope,
        w.doctor,
        w.patientId,
        { category: "FOOD", substance: `Sonda ${generateUuidV7().slice(-6)}`, severity: "MILD" },
        PROBE_META,
      ),
  }),
  "PATCH /api/v1/patients/[id]/allergies": chart({
    scenario: "edits an allergy",
    withAccess: "resolves",
    run: (w) => updatePatientAllergy(w.scope, w.doctor, w.patientId, w.allergyId, { severity: "SEVERE" }, PROBE_META),
  }),
  "POST /api/v1/patients/[id]/allergy-reports/[reportId]/review": chart({
    scenario: "dismisses a patient-reported allergy",
    withAccess: "resolves",
    run: (w) =>
      reviewAllergyReport(
        w.scope,
        w.doctor,
        w.patientId,
        w.allergyReportId,
        { outcome: "DISMISSED", reason: "Sonda de acesso" },
        PROBE_META,
      ),
  }),
  "GET /api/v1/patients/[id]/conditions": chart({
    scenario: "lists problems",
    withAccess: "resolves",
    run: (w) => listPatientConditions(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "POST /api/v1/patients/[id]/conditions": chart({
    scenario: "records a problem",
    withAccess: "resolves",
    run: (w) => createPatientCondition(w.scope, w.doctor, w.patientId, { description: "Asma brônquica" }, PROBE_META),
  }),
  "PATCH /api/v1/patients/[id]/conditions": chart({
    scenario: "resolves a problem",
    withAccess: "resolves",
    run: (w) =>
      updatePatientCondition(
        w.scope,
        w.doctor,
        w.patientId,
        { conditionId: w.conditionId, clinicalStatus: "RESOLVED" },
        PROBE_META,
      ),
  }),
  "GET /api/v1/patients/[id]/medications": chart({
    scenario: "lists medications in use",
    withAccess: "resolves",
    run: (w) => listPatientMedications(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "POST /api/v1/patients/[id]/medications": chart({
    scenario: "records a medication in use",
    withAccess: "resolves",
    run: (w) => createPatientMedication(w.scope, w.doctor, w.patientId, { medicationName: "Losartana 50 mg" }, PROBE_META),
  }),
  "PATCH /api/v1/patients/[id]/medications": chart({
    scenario: "stops a medication",
    withAccess: "resolves",
    run: (w) =>
      updatePatientMedication(w.scope, w.doctor, w.patientId, { medicationId: w.medicationId, isActive: false }, PROBE_META),
  }),
  "GET /api/v1/patients/[id]/vital-signs": chart({
    scenario: "reads the latest vital signs",
    withAccess: "resolves",
    run: (w) => listLatestVitalSigns(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "GET /api/v1/patients/[id]/observations": chart({
    scenario: "reads the observation series",
    withAccess: "resolves",
    run: (w) => listObservationSeries(w.scope, w.doctor, w.patientId, {}, PROBE_META),
  }),
  "GET /api/v1/patients/[id]/export": chart({
    scenario: "exports the integral medical record",
    withAccess: "resolves",
    run: (w) => exportPatientIntegralProntuarioPdf(w.scope, w.doctor, w.patientId, PROBE_META),
  }),
  "GET /api/v1/exam-orders": chart({
    scenario: "lists exam orders",
    withAccess: "resolves",
    run: (w) => listExamOrders(w.scope, w.doctor, { patientId: w.patientId }, PROBE_META),
  }),
  "POST /api/v1/exam-orders": chart({
    scenario: "orders an exam",
    withAccess: "resolves",
    run: (w) => createExamOrder(w.scope, w.doctor, { patientId: w.patientId, examName: "Hemograma completo" }, PROBE_META),
  }),
  "GET /api/v1/exam-orders/[id]/result-values": chart({
    scenario: "reads the lab result table of an exam order",
    withAccess: "resolves",
    run: (w) => getExamResultEntry(w.scope, w.doctor, w.examOrderId, PROBE_META),
  }),
  "POST /api/v1/exam-orders/[id]/result-values": chart({
    scenario: "records the lab values of an exam order",
    withAccess: "resolves",
    run: (w) =>
      recordExamResultValues(
        w.scope,
        w.doctor,
        w.examOrderId,
        { collectedAt: "2026-12-08", values: [{ code: "HEMOGLOBIN", value: 13 }] },
        PROBE_META,
      ),
  }),
  "GET /api/v1/patients/[id]/external-exam-results": chart({
    scenario: "reads the empty table of an external lab result",
    withAccess: "resolves",
    run: (w) => getExternalExamResultTemplate(w.scope, w.doctor, w.patientId, { examName: "Hemograma Completo" }),
  }),
  "POST /api/v1/patients/[id]/external-exam-results": chart({
    scenario: "records an external lab result",
    withAccess: "resolves",
    run: (w) =>
      recordExternalExamResult(
        w.scope,
        w.doctor,
        w.patientId,
        { examName: "Glicemia de Jejum", collectedAt: "2026-12-08", values: [{ code: "GLUCOSE_FASTING", value: 90 }] },
        PROBE_META,
      ),
  }),
  "PATCH /api/v1/exam-orders/[id]": chart({
    scenario: "cancels an exam order",
    withAccess: "resolves",
    run: (w) => updateExamOrder(w.scope, w.doctor, w.examOrderId, { status: "CANCELLED" }, PROBE_META),
  }),
  // The doctor's own order without a result: no automatic EXAM_RESULT_REVIEW access.
  "POST /api/v1/encounters/[id]/draft-access": chart({
    scenario: "opens the chart from an encounter of the inbox that holds no draft of the doctor",
    withAccess: "resolves",
    run: (w) => openOwnDraftForCompletion(w.scope, w.doctor, w.encounterWithoutRecordId, PROBE_META),
  }),
  "POST /api/v1/exam-orders/[id]/review-access": chart({
    scenario: "opens the chart from an exam order of the inbox",
    withAccess: "resolves",
    run: (w) => openExamResultForReview(w.scope, w.doctor, w.examOrderId, PROBE_META),
  }),
  "GET /api/v1/attachments": chart(
    {
      scenario: "lists the patient's files",
      withAccess: "resolves",
      run: (w) => listAttachments(w.scope, w.doctor, { patientId: w.patientId }, PROBE_META),
    },
    {
      scenario: "lists the files of the doctor's own encounter",
      withAccess: "resolves",
      run: (w) => listAttachments(w.scope, w.doctor, { encounterId: w.encounterId }, PROBE_META),
    },
  ),
  "POST /api/v1/attachments": chart({
    scenario: "uploads a file",
    withAccess: "resolves",
    run: (w) =>
      uploadAttachment(
        w.scope,
        w.doctor,
        { patientId: w.patientId, fileName: "sonda.png", mimeType: "image/png", data: PNG_BYTES },
        PROBE_META,
        w.attachmentStorage,
      ),
  }),
  "GET /api/v1/attachments/[id]": chart({
    scenario: "downloads a file",
    withAccess: "resolves",
    run: (w) => downloadAttachment(w.scope, w.doctor, w.attachmentId, PROBE_META, w.attachmentStorage),
  }),
  "GET /api/v1/consents": chart({
    scenario: "lists consent terms",
    withAccess: "resolves",
    run: (w) => listPatientConsents(w.scope, w.doctor, { patientId: w.patientId }, PROBE_META),
  }),
  "POST /api/v1/consents": chart({
    scenario: "issues a consent term",
    withAccess: "resolves",
    run: (w) =>
      createConsentTerm(
        w.scope,
        w.doctor,
        {
          patientId: w.patientId,
          templateKey: CONSENT_TEMPLATE.key,
          title: CONSENT_TEMPLATE.title,
          bodyText: CONSENT_TEMPLATE.bodyText,
        },
        PROBE_META,
      ),
  }),
  "GET /api/v1/consents/[id]/pdf": chart({
    scenario: "exports a consent term (refused afterwards: it is not signed)",
    withAccess: "passesGate",
    run: (w) => renderConsentTermPdf(w.scope, w.doctor, w.consentTermId, PROBE_META),
  }),
  "POST /api/v1/consents/[id]/reissue": chart({
    scenario: "reissues a consent link (refused afterwards: it is not blocked)",
    withAccess: "passesGate",
    run: (w) => reissueConsentTerm(w.scope, w.doctor, w.consentTermId, PROBE_META),
  }),
  "GET /api/v1/documents": chart(
    {
      scenario: "lists the patient's documents",
      withAccess: "resolves",
      run: (w) => listClinicalDocuments(w.scope, w.doctor, { patientId: w.patientId }, PROBE_META),
    },
    {
      scenario: "lists the documents of the doctor's own encounter",
      withAccess: "resolves",
      run: (w) => listClinicalDocuments(w.scope, w.doctor, { encounterId: w.encounterId }, PROBE_META),
    },
  ),
  "POST /api/v1/documents": chart({
    scenario: "issues a certificate on the doctor's own encounter",
    withAccess: "resolves",
    run: (w) =>
      createClinicalDocument(
        w.scope,
        w.doctor,
        {
          encounterId: w.encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          body: "Atestado da sonda de acesso.",
          certificateKind: "COMPARECIMENTO",
        },
        PROBE_META,
        w.documentStore,
      ),
  }),
  "POST /api/v1/documents/prescriptions": chart({
    scenario: "issues the consultation's prescriptions, reading allergies and medications",
    withAccess: "resolves",
    run: (w) =>
      issuePrescriptions(
        w.scope,
        w.doctor,
        { idempotencyKey: randomUUID(), encounterId: w.encounterId, items: [{ medication: "Loratadina 10 mg", frequency: "1x ao dia" }] },
        PROBE_META,
        w.documentStore,
      ),
  }),
  "GET /api/v1/documents/[id]/pdf": chart({
    scenario: "downloads a document PDF",
    withAccess: "resolves",
    run: (w) => downloadClinicalDocumentPdf(w.scope, w.doctor, w.documentId, PROBE_META, w.documentStore),
  }),
  "POST /api/v1/documents/[id]/share": chart({
    scenario: "shares a document",
    withAccess: "resolves",
    run: (w) => createDocumentShareLink(w.scope, w.doctor, w.documentId, {}, PROBE_META),
  }),
  "POST /api/v1/documents/[id]/revoke": chart({
    scenario: "revokes a document",
    withAccess: "resolves",
    run: (w) => revokeClinicalDocument(w.scope, w.doctor, w.documentId, { reason: "Emitido por engano." }, PROBE_META),
  }),
};
