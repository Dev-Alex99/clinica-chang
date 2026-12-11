import type { NextRequest, NextResponse } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { openExamResultForReview } from "@/lib/clinical/exam-result-review-access";
import { homeJsonResponse, homeRouteErrorResponse } from "@/lib/home/home-http";

interface ReviewAccessRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/**
 * `POST`: "Abrir" on an exam result of the inbox. For the doctor's own result it records the
 * `EXAM_RESULT_REVIEW` chart access; it returns the patient whose chart to open.
 */
export async function POST(request: NextRequest, context: ReviewAccessRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const { id } = await context.params;
    const access = await openExamResultForReview(scope, actor, id, extractRequestClientMetadata(request.headers));
    return homeJsonResponse({ data: access }, 200);
  } catch (error: unknown) {
    return homeRouteErrorResponse(error, "POST /api/v1/exam-orders/[id]/review-access", actor.userId);
  }
}
