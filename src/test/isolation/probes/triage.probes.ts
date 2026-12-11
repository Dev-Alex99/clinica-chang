import {
  canRecordReceptionTriage,
  getEncounterTriage,
  recordTriage,
} from "@/lib/triage/triage-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** Reception pre-triage (spec 03, ticket 07): a clinic never reads or writes another's triage. */
export const TRIAGE_PROBES: readonly ServiceProbe[] = [
  {
    operation: getEncounterTriage,
    scenario: "reads the triage of the other clinic's encounter",
    expect: "notFound",
    run: (w) => getEncounterTriage(w.scope, w.actors.doctor, w.target.encounterId, META),
  },
  {
    operation: recordTriage,
    scenario: "records a triage on the other clinic's encounter from reception",
    expect: "notFound",
    run: (w) =>
      recordTriage(
        w.scope,
        w.actors.secretary,
        w.target.encounterId,
        { chiefComplaint: "Sonda de isolamento", vitalSigns: { heartRate: 90 } },
        META,
      ),
  },
  {
    operation: canRecordReceptionTriage,
    scenario: "asks whether reception may record pre-triage",
    expect: "noLeak",
    withoutPositiveControl: "answers a boolean from the acting clinic's own setting",
    run: (w) => canRecordReceptionTriage(w.scope, w.actors.secretary),
  },
];
