import { getPatientPrivacy, recordPatientPrivacy } from "@/lib/privacy/patient-privacy-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** The patient's privacy notice acknowledgement and optional consents (legal tickets 1-2). */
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
];
