import { exportPatientPrivacyDeclarationPdf } from "@/lib/privacy/art19-declaration-pdf";
import {
  createDataSubjectRequest,
  getDataSubjectRequestById,
  listDataSubjectRequests,
  updateDataSubjectRequest,
} from "@/lib/privacy/data-subject-requests-service";
import { getPatientPrivacy, recordPatientPrivacy } from "@/lib/privacy/patient-privacy-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** Privacy notice acknowledgement, optional consents, Art. 18 requests & Art. 19 II declaration. */
export const PRIVACY_PROBES: readonly ServiceProbe[] = [
  {
    operation: getPatientPrivacy,
    scenario: "reads the privacy records of the other clinic's patient",
    expect: "notFound",
    run: (w) => getPatientPrivacy(w.scope, w.actors.secretary, w.target.patientId, META),
  },
  {
    operation: recordPatientPrivacy,
    scenario: "records a consent for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      recordPatientPrivacy(
        w.scope,
        w.actors.secretary,
        w.target.patientId,
        { declarant: "PATIENT", events: [{ subject: "REMINDERS", action: "GRANTED" }] },
        META,
      ),
  },
  {
    operation: createDataSubjectRequest,
    scenario: "registers a data subject request for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createDataSubjectRequest(
        w.scope,
        w.actors.admin,
        { patientId: w.target.patientId, rightType: "CONFIRMATION_ACCESS" },
        META,
      ),
  },
  {
    operation: listDataSubjectRequests,
    scenario: "lists data subject requests searching the other clinic's patient name",
    expect: "noLeak",
    run: (w) => listDataSubjectRequests(w.scope, w.actors.admin, { q: w.targetTag }, META),
  },
  {
    operation: getDataSubjectRequestById,
    scenario: "reads the other clinic's data subject request",
    expect: "notFound",
    run: (w) =>
      getDataSubjectRequestById(w.scope, w.actors.admin, w.target.dataSubjectRequestId, META),
  },
  {
    operation: updateDataSubjectRequest,
    scenario: "updates the other clinic's data subject request",
    expect: "notFound",
    run: (w) =>
      updateDataSubjectRequest(
        w.scope,
        w.actors.admin,
        w.target.dataSubjectRequestId,
        { status: "IN_PROGRESS" },
        META,
      ),
  },
  {
    operation: exportPatientPrivacyDeclarationPdf,
    scenario: "exports the LGPD Art. 19 II declaration for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      exportPatientPrivacyDeclarationPdf(w.scope, w.actors.admin, w.target.patientId, META),
  },
];
