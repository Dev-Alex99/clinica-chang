import {
  recordImmunotherapyDose,
  recordImmunotherapyReaction,
} from "@/lib/immunotherapy/immunotherapy-dose-service";
import {
  getEncounterImmunotherapy,
  listOwnImmunotherapyObservations,
} from "@/lib/immunotherapy/immunotherapy-observations-service";
import {
  listImmunotherapyCourses,
  startImmunotherapyCourse,
  updateImmunotherapyCourse,
} from "@/lib/immunotherapy/immunotherapy-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

const COURSE = {
  allergens: "Sonda de isolamento",
  manufacturer: "Sonda",
  lotNumber: "S-1",
  concentration: "1:100",
  phase: "INDUCTION",
  intervalDays: 7,
} as const;

/** Immunotherapy (spec 04, ticket 12): a clinic never reads or writes another's courses and doses. */
export const IMMUNOTHERAPY_PROBES: readonly ServiceProbe[] = [
  {
    operation: listImmunotherapyCourses,
    scenario: "lists the immunotherapy of the other clinic's patient",
    expect: "notFound",
    run: (w) => listImmunotherapyCourses(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: startImmunotherapyCourse,
    scenario: "starts a course for the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      startImmunotherapyCourse(w.scope, w.actors.doctor, w.target.patientId, COURSE, META),
  },
  {
    operation: updateImmunotherapyCourse,
    scenario: "changes the other clinic's course",
    expect: "notFound",
    run: (w) =>
      updateImmunotherapyCourse(
        w.scope,
        w.actors.doctor,
        w.target.immunotherapyCourseId,
        { expectedUpdatedAt: new Date().toISOString(), status: "STOPPED" },
        META,
      ),
  },
  {
    operation: recordImmunotherapyDose,
    scenario: "records a dose in the other clinic's course from its own encounter",
    expect: "notFound",
    run: (w) =>
      recordImmunotherapyDose(
        w.scope,
        w.actors.doctor,
        w.target.immunotherapyCourseId,
        { encounterId: w.own.encounterId, doseMl: 0.1, arm: "LEFT" },
        META,
      ),
  },
  {
    operation: recordImmunotherapyDose,
    scenario: "records a dose of its own course in the other clinic's encounter",
    expect: "refused",
    run: (w) =>
      recordImmunotherapyDose(
        w.scope,
        w.actors.doctor,
        w.own.immunotherapyCourseId,
        { encounterId: w.target.encounterId, doseMl: 0.1, arm: "LEFT" },
        META,
      ),
  },
  {
    operation: recordImmunotherapyReaction,
    scenario: "records the reaction to the other clinic's dose",
    expect: "notFound",
    run: (w) =>
      recordImmunotherapyReaction(
        w.scope,
        w.actors.doctor,
        w.target.immunotherapyDoseId,
        { grade: "NONE" },
        META,
      ),
  },
  {
    operation: getEncounterImmunotherapy,
    scenario: "reads the immunotherapy of the other clinic's encounter",
    expect: "notFound",
    run: (w) => getEncounterImmunotherapy(w.scope, w.actors.doctor, w.target.encounterId, META),
  },
  {
    operation: listOwnImmunotherapyObservations,
    scenario: "lists the doctor's own doses awaiting a reaction",
    expect: "noLeak",
    run: (w) => listOwnImmunotherapyObservations(w.scope, w.actors.doctor),
  },
];
