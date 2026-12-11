import { randomBytes } from "node:crypto";
import {
  createPatientAllergy,
  listPatientAllergies,
  updatePatientAllergy,
} from "@/lib/clinical/allergies-service";
import {
  listPendingAllergyReports,
  reviewAllergyReport,
} from "@/lib/clinical/allergy-report-service";
import { searchCid10Codes } from "@/lib/clinical/cid10-search";
import { searchClinicalCodes } from "@/lib/clinical/clinical-code-search";
import { convertClinicalRecordForm } from "@/lib/clinical/clinical-record-form-conversion";
import {
  addClinicalRecordAddendum,
  createClinicalRecord,
  getClinicalRecordById,
  listClinicalRecords,
  signClinicalRecord,
  updateClinicalRecord,
} from "@/lib/clinical/clinical-service";
import {
  createPatientCondition,
  listPatientConditions,
  updatePatientCondition,
} from "@/lib/clinical/conditions-service";
import {
  createExamOrder,
  listExamOrders,
  updateExamOrder,
} from "@/lib/clinical/exam-orders-service";
import {
  getExamResultEntry,
  getExternalExamResultTemplate,
  recordExamResultValues,
  recordExternalExamResult,
} from "@/lib/clinical/exam-result-values-service";
import {
  createPatientMedication,
  listPatientMedications,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { getChartAccessStatus, grantChartAccess } from "@/lib/clinical/chart-access-service";
import { getCopyForwardSource } from "@/lib/clinical/copy-forward-service";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { promoteRecordCodeToProblem } from "@/lib/clinical/promote-condition-service";
import { listObservationSeries } from "@/lib/clinical/observation-series-service";
import { listLatestVitalSigns } from "@/lib/clinical/vital-signs-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** A value no other call used, for creations that run once per probe run. */
function unique(label: string): string {
  return `${label} ${randomBytes(4).toString("hex")}`;
}

/** Medical record and patient chart: records, allergies, reports, conditions, medications, exams. */
export const CLINICAL_PROBES: readonly ServiceProbe[] = [
  {
    operation: listPatientAllergies,
    scenario: "lists the allergies of the other clinic's patient",
    expect: "notFound",
    run: (w) => listPatientAllergies(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: createPatientAllergy,
    scenario: "records an allergy for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createPatientAllergy(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { category: "MEDICATION", substance: unique("Sonda"), severity: "MILD" },
        META,
      ),
  },
  {
    operation: updatePatientAllergy,
    scenario: "edits the other clinic's allergy through the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      updatePatientAllergy(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        w.target.allergyId,
        { severity: "SEVERE" },
        META,
      ),
  },
  {
    operation: updatePatientAllergy,
    scenario: "edits the other clinic's allergy through its own patient",
    expect: "notFound",
    run: (w) =>
      updatePatientAllergy(
        w.scope,
        w.actors.doctor,
        w.own.patientId,
        w.target.allergyId,
        { severity: "SEVERE" },
        META,
      ),
  },
  {
    operation: listPendingAllergyReports,
    scenario: "lists the pending allergy reports of the other clinic's patient",
    expect: "notFound",
    run: (w) => listPendingAllergyReports(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: reviewAllergyReport,
    scenario: "dismisses the other clinic's allergy report",
    expect: "notFound",
    run: (w) =>
      reviewAllergyReport(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        w.target.allergyReportId,
        { outcome: "DISMISSED", reason: "Sonda de isolamento" },
        META,
      ),
  },
  {
    operation: reviewAllergyReport,
    scenario: "confirms the other clinic's allergy report into its own patient",
    expect: "notFound",
    run: (w) =>
      reviewAllergyReport(
        w.scope,
        w.actors.doctor,
        w.own.patientId,
        w.target.allergyReportId,
        {
          outcome: "CONFIRMED",
          allergies: [{ category: "FOOD", substance: unique("Sonda"), severity: "MILD" }],
        },
        META,
      ),
  },
  {
    operation: listLatestVitalSigns,
    scenario: "lists the latest vital signs of the other clinic's patient",
    expect: "notFound",
    run: (w) => listLatestVitalSigns(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: listObservationSeries,
    scenario: "lists the observation series of the other clinic's patient",
    expect: "notFound",
    run: (w) => listObservationSeries(w.scope, w.actors.doctor, w.target.patientId, {}, META),
  },
  {
    operation: getPatientSummary,
    scenario: "reads the summary of the other clinic's patient",
    expect: "notFound",
    run: (w) => getPatientSummary(w.scope, w.actors.doctor, w.target.patientId, {}, META),
  },
  {
    operation: getPatientSummary,
    scenario: "reads the summary of the other clinic's patient during its encounter",
    expect: "notFound",
    run: (w) =>
      getPatientSummary(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { encounterId: w.target.encounterId },
        META,
      ),
  },
  {
    operation: grantChartAccess,
    scenario: "opens the chart of the other clinic's patient with a reason",
    expect: "notFound",
    run: (w) =>
      grantChartAccess(
        w.scope,
        w.actors.doctor,
        { patientId: w.target.patientId, reasonCode: "CONTINUITY_OF_CARE" },
        META,
      ),
  },
  {
    operation: getChartAccessStatus,
    scenario: "asks where the search sends the doctor for the other clinic's patient",
    expect: "notFound",
    run: (w) => getChartAccessStatus(w.scope, w.actors.doctor, w.target.patientId),
  },
  {
    operation: searchClinicalCodes,
    scenario: "searches the shared CID-10 catalogue",
    expect: "noLeak",
    withoutPositiveControl: "the CID-10/CIAP-2 catalogue is global and holds no clinic data",
    run: (w) => searchClinicalCodes(w.scope, w.actors.doctor, { system: "CID10", q: "J0" }),
  },
  {
    operation: searchCid10Codes,
    scenario: "ranks the CID-10 catalogue by the doctor's own most used codes",
    expect: "noLeak",
    withoutPositiveControl:
      "the ranking counts only codes, and the catalogue is global with no clinic data",
    run: (w) => searchCid10Codes(w.scope, w.actors.doctor.professionalId, "", 20),
  },
  {
    operation: convertClinicalRecordForm,
    scenario: "converts the form of the other clinic's record",
    expect: "notFound",
    run: (w) =>
      convertClinicalRecordForm(w.scope, w.actors.doctor, w.target.clinicalRecordId, META),
  },
  {
    operation: listClinicalRecords,
    scenario: "lists the records of the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      listClinicalRecords(w.scope, w.actors.doctor, { patientId: w.target.patientId }, META),
  },
  {
    operation: listClinicalRecords,
    scenario: "lists the records of the other clinic's encounter",
    expect: "noLeak",
    run: (w) =>
      listClinicalRecords(w.scope, w.actors.doctor, { encounterId: w.target.encounterId }, META),
  },
  {
    operation: getClinicalRecordById,
    scenario: "reads the other clinic's record",
    expect: "notFound",
    run: (w) => getClinicalRecordById(w.scope, w.actors.doctor, w.target.clinicalRecordId, META),
  },
  {
    operation: createClinicalRecord,
    scenario: "writes a record on the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      createClinicalRecord(
        w.scope,
        w.actors.doctor,
        {
          encounterId: w.target.encounterId,
          subjective: "Sonda de isolamento.",
          specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
        },
        META,
      ),
  },
  {
    operation: updateClinicalRecord,
    scenario: "edits the other clinic's record",
    expect: "notFound",
    run: (w) =>
      updateClinicalRecord(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        { subjective: "Sonda." },
        META,
      ),
  },
  {
    operation: signClinicalRecord,
    scenario: "signs the other clinic's record",
    expect: "notFound",
    run: (w) => signClinicalRecord(w.scope, w.actors.doctor, w.target.clinicalRecordId, META),
  },
  {
    operation: addClinicalRecordAddendum,
    scenario: "appends to the other clinic's record",
    expect: "notFound",
    run: (w) =>
      addClinicalRecordAddendum(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        { reason: "Correção", content: "Adendo de sonda." },
        META,
      ),
  },
  {
    operation: listPatientConditions,
    scenario: "lists the conditions of the other clinic's patient",
    expect: "notFound",
    run: (w) => listPatientConditions(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: createPatientCondition,
    scenario: "records a condition for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createPatientCondition(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { description: unique("Sonda") },
        META,
      ),
  },
  {
    operation: getCopyForwardSource,
    scenario: "reads the copy-forward source of the other clinic's prontuário",
    expect: "notFound",
    run: (w) => getCopyForwardSource(w.scope, w.actors.doctor, w.target.clinicalRecordId, META),
  },
  {
    operation: promoteRecordCodeToProblem,
    scenario: "promotes a code of the other clinic's prontuário to an active problem",
    expect: "notFound",
    run: (w) =>
      promoteRecordCodeToProblem(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        { system: "CID10", code: "I10" },
        META,
      ),
  },
  {
    operation: updatePatientCondition,
    scenario: "edits the other clinic's condition through the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      updatePatientCondition(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { conditionId: w.target.conditionId, notes: "Sonda" },
        META,
      ),
  },
  {
    operation: updatePatientCondition,
    scenario: "edits the other clinic's condition through its own patient",
    expect: "notFound",
    run: (w) =>
      updatePatientCondition(
        w.scope,
        w.actors.doctor,
        w.own.patientId,
        { conditionId: w.target.conditionId, notes: "Sonda" },
        META,
      ),
  },
  {
    operation: listPatientMedications,
    scenario: "lists the medications of the other clinic's patient",
    expect: "notFound",
    run: (w) => listPatientMedications(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: createPatientMedication,
    scenario: "records a medication for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createPatientMedication(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { medicationName: unique("Sonda") },
        META,
      ),
  },
  {
    operation: updatePatientMedication,
    scenario: "edits the other clinic's medication through the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      updatePatientMedication(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        { medicationId: w.target.medicationId, notes: "Sonda" },
        META,
      ),
  },
  {
    operation: updatePatientMedication,
    scenario: "edits the other clinic's medication through its own patient",
    expect: "notFound",
    run: (w) =>
      updatePatientMedication(
        w.scope,
        w.actors.doctor,
        w.own.patientId,
        { medicationId: w.target.medicationId, notes: "Sonda" },
        META,
      ),
  },
  {
    operation: listExamOrders,
    scenario: "lists the exam orders of the other clinic's patient",
    expect: "notFound",
    run: (w) => listExamOrders(w.scope, w.actors.doctor, { patientId: w.target.patientId }, META),
  },
  {
    operation: createExamOrder,
    scenario: "orders an exam for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createExamOrder(
        w.scope,
        w.actors.doctor,
        { patientId: w.target.patientId, examName: unique("Sonda") },
        META,
      ),
  },
  {
    operation: createExamOrder,
    scenario: "orders an exam for its own patient on the other clinic's encounter",
    expect: "refused",
    run: (w) =>
      createExamOrder(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          encounterId: w.target.encounterId,
          examName: unique("Sonda"),
        },
        META,
      ),
  },
  {
    operation: createExamOrder,
    scenario: "orders an exam for its own patient from the other clinic's document",
    expect: "refused",
    run: (w) =>
      createExamOrder(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          sourceDocumentId: w.target.documentId,
          examName: unique("Sonda"),
        },
        META,
      ),
  },
  {
    operation: updateExamOrder,
    scenario: "records a result on the other clinic's exam order",
    expect: "notFound",
    run: (w) =>
      updateExamOrder(
        w.scope,
        w.actors.doctor,
        w.target.examOrderId,
        { status: "RESULT_RECEIVED", resultSummary: "Sonda" },
        META,
      ),
  },
  {
    operation: getExamResultEntry,
    scenario: "reads the lab result table of the other clinic's exam order",
    expect: "notFound",
    run: (w) => getExamResultEntry(w.scope, w.actors.doctor, w.target.examOrderId, META),
  },
  {
    operation: recordExamResultValues,
    scenario: "records lab values on the other clinic's exam order",
    expect: "notFound",
    run: (w) =>
      recordExamResultValues(
        w.scope,
        w.actors.doctor,
        w.target.examOrderId,
        { collectedAt: "2026-12-08", values: [{ code: "HEMOGLOBIN", value: 13 }] },
        META,
      ),
  },
  {
    operation: getExternalExamResultTemplate,
    scenario: "reads the external result table for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      getExternalExamResultTemplate(w.scope, w.actors.doctor, w.target.patientId, {
        examName: "Hemograma Completo",
      }),
  },
  {
    operation: recordExternalExamResult,
    scenario: "records an external lab result for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      recordExternalExamResult(
        w.scope,
        w.actors.doctor,
        w.target.patientId,
        {
          examName: unique("Sonda"),
          collectedAt: "2026-12-08",
          values: [{ code: "HEMOGLOBIN", value: 13 }],
        },
        META,
      ),
  },
  {
    operation: updateExamOrder,
    scenario: "attaches the other clinic's file as the result of its own exam order",
    expect: "refused",
    run: (w) =>
      updateExamOrder(
        w.scope,
        w.actors.doctor,
        w.own.examOrderId,
        { status: "RESULT_RECEIVED", resultAttachmentId: w.target.attachmentId },
        META,
      ),
  },
];
