import { eq } from "drizzle-orm";
import { examOrders } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { openPatientChart, resolveChartAccess } from "./chart-access";
import type { GrantedChartAccess } from "./chart-access";
import { insertChartAccessGrant } from "./chart-access-service";
import { examOrderIdParamSchema, ExamOrderNotFoundError } from "./exam-orders-service";

/** Exam order states whose result the requesting doctor may come back to. */
const RESULT_STATUSES: ReadonlySet<string> = new Set(["RESULT_RECEIVED", "REVIEWED"]);

export interface ExamResultReviewAccess {
  readonly patientId: string;
  /** The chart access the doctor now holds. */
  readonly basis: GrantedChartAccess["basis"];
}

/**
 * "Abrir" on an exam result in the inbox (spec 03, D5/D6): when the order is the doctor's own and
 * has a result, the doctor holds an `EXAM_RESULT_REVIEW` access to the patient's chart for the
 * rest of the clinic day without being asked, still recorded as a grant row and audited as
 * `CHART_ACCESS_GRANTED`. The chart is then opened through {@link openPatientChart} (ticket 20):
 * another doctor's order, or one without a result, grants nothing, so without another basis it is
 * refused with 403 `CHART_ACCESS_REASON_REQUIRED` (audited) and the chart asks for a reason as
 * usual. An order of another clinic is 404.
 */
export async function openExamResultForReview(
  scope: TenantScope,
  actor: AuthActor,
  rawExamOrderId: string,
  clientMeta?: RequestClientMetadata,
  now: Date = new Date(),
): Promise<ExamResultReviewAccess> {
  const professionalId = actor.professionalId;
  if (!hasRole(actor, "DOCTOR") || !hasActiveCouncil(actor, "CRM") || professionalId === null) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      userMessagePtBr: "Apenas o médico solicitante revisa resultados de exame.",
    });
  }
  const examOrderId = examOrderIdParamSchema.parse(rawExamOrderId);

  return scope.run(async (tx) => {
    const [order] = await tx
      .select({
        patientId: examOrders.patientId,
        requestedBy: examOrders.requestedByProfessionalId,
        status: examOrders.status,
      })
      .from(examOrders)
      .where(eq(examOrders.id, examOrderId))
      .limit(1);
    if (order === undefined) {
      throw new ExamOrderNotFoundError(examOrderId);
    }
    const isOwnResult = order.requestedBy === professionalId && RESULT_STATUSES.has(order.status);
    if (isOwnResult && (await resolveChartAccess(tx, actor, order.patientId, now)).basis === "NONE") {
      await insertChartAccessGrant(
        tx,
        actor,
        { professionalId, patientId: order.patientId, reasonCode: "EXAM_RESULT_REVIEW", reasonNote: null },
        clientMeta,
        now,
        { examOrderId },
      );
    }
    const chart = await openPatientChart(tx, actor, order.patientId);
    return { patientId: chart.patientId, basis: chart.access.basis };
  });
}
