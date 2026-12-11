import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { getPsychologyCarryOver, psychologyCarryOverEncounterIdSchema } from "@/lib/psychology/psychology-carry-over";
import { psychologyErrorResponse, psychologyJsonResponse } from "@/lib/psychology/psychology-http";

/** `GET /api/v1/psychology-records/carry-over?encounterId=`: the previous session focus (CRP only). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  try {
    const encounterId = psychologyCarryOverEncounterIdSchema.parse(request.nextUrl.searchParams.get("encounterId"));
    const clientMeta = extractRequestClientMetadata(request.headers);
    const carryOver = await getPsychologyCarryOver(scope, actor, encounterId, clientMeta);
    return psychologyJsonResponse({ data: carryOver }, 200);
  } catch (error: unknown) {
    return psychologyErrorResponse(error, "GET /api/v1/psychology-records/carry-over", actor.userId);
  }
}
