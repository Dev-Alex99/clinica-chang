import type { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  getPsychologyCarryOver,
  psychologyCarryOverEncounterIdSchema,
} from "@/lib/psychology/psychology-carry-over";
import { psychologyJsonResponse } from "@/lib/psychology/psychology-http";
import { apiHandler } from "@/lib/http/api-handler";

/** `GET /api/v1/psychology-records/carry-over?encounterId=`: the previous session focus (CRP only). */
export const GET = apiHandler(
  "GET /api/v1/psychology-records/carry-over",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const encounterId = psychologyCarryOverEncounterIdSchema.parse(
      request.nextUrl.searchParams.get("encounterId"),
    );
    const clientMeta = extractRequestClientMetadata(request.headers);
    const carryOver = await getPsychologyCarryOver(scope, actor, encounterId, clientMeta);
    return psychologyJsonResponse({ data: carryOver }, 200);
  },
  { validationMessage: "Dados inválidos." },
);
