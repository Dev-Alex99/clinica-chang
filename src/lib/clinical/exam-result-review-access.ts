import { eq } from "drizzle-orm";
import { examOrders } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { resolveChartAccess } from "./chart-access";
import type { ChartAccessBasis } from "./chart-access";
import { insertChartAccessGrant } from "./chart-access-service";
import { examOrderIdParamSchema, ExamOrderNotFoundError } from "./exam-orders-service";

/** Exam order states whose result the requesting doctor may come back to. */
const RESULT_STATUSES: ReadonlySet<string> = new Set(["RESULT_RECEIVED", "REVIEWED"]);

export interface ExamResultReviewAccess {
  readonly patientId: string;
  /** The chart access the doctor now holds; `NONE` means the chart will ask for a reason. */
  readonly basis: ChartAccessBasis;
}

/**
 * "Abrir" on an exam result in the inbox (spec 03, D5/D6): when the order is the doctor's own and
 * has a result, the doctor holds an `EXAM_RESULT_REVIEW` access to the patient's chart for the
 * rest of the clinic day without being asked, still recorded as a grant row and audited as
 * `CHART_ACCESS_GRANTED`. Another doctor's order, or one without a result, grants nothing: the
 * chart then asks for a reason as usual. An order of another clinic is 404.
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
    const access = await resolveChartAccess(tx, actor, order.patientId, now);
    const isOwnResult = order.requestedBy === professionalId && RESULT_STATUSES.has(order.status);
    if (access.basis !== "NONE" || !isOwnResult) {
      return { patientId: order.patientId, basis: access.basis };
    }
    await insertChartAccessGrant(
      tx,
      actor,
      { professionalId, patientId: order.patientId, reasonCode: "EXAM_RESULT_REVIEW", reasonNote: null },
      clientMeta,
      now,
      { examOrderId },
    );
    return { patientId: order.patientId, basis: "GRANT" };
  });
}
