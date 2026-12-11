import { openExamResultForReview } from "@/lib/clinical/exam-result-review-access";
import { getProfessionalAgenda } from "@/lib/home/professional-agenda-service";
import {
  countProfessionalInbox,
  getProfessionalInbox,
} from "@/lib/home/professional-inbox-service";
import { openOwnDraftForCompletion } from "@/lib/home/unsigned-draft-access";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** The professional's home (spec 03, ticket 10): inbox, its badge count, agenda and result review. */
export const HOME_PROBES: readonly ServiceProbe[] = [
  {
    operation: getProfessionalInbox,
    scenario: "reads the doctor's inbox",
    expect: "noLeak",
    run: (w) => getProfessionalInbox(w.scope, w.actors.doctor, META),
  },
  {
    operation: getProfessionalInbox,
    scenario: "reads the psychologist's inbox",
    expect: "noLeak",
    run: (w) => getProfessionalInbox(w.scope, w.actors.psychologist, META),
  },
  {
    operation: countProfessionalInbox,
    scenario: "counts the doctor's inbox for the navigation badge",
    expect: "noLeak",
    withoutPositiveControl: "Returns counts only: no id or text of any clinic to find.",
    run: (w) => countProfessionalInbox(w.scope, w.actors.doctor),
  },
  {
    operation: getProfessionalAgenda,
    scenario: "reads the doctor's agenda of this week",
    expect: "noLeak",
    run: (w) => getProfessionalAgenda(w.scope, w.actors.doctor, { range: "WEEK" }),
  },
  {
    operation: openExamResultForReview,
    scenario: "opens the result of the other clinic's exam order",
    expect: "notFound",
    run: (w) => openExamResultForReview(w.scope, w.actors.doctor, w.target.examOrderId, META),
  },
  {
    operation: openOwnDraftForCompletion,
    scenario: "opens the unsigned draft of the other clinic's encounter",
    expect: "notFound",
    run: (w) => openOwnDraftForCompletion(w.scope, w.actors.doctor, w.target.encounterId, META),
  },
];
