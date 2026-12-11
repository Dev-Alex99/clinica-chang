import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { getChartAccessStatus, grantChartAccess, grantChartAccessSchema } from "@/lib/clinical/chart-access-service";
import { logger } from "@/lib/logger";
import { PatientNotFoundError } from "@/lib/patients/patient-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ChartAccessRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function chartAccessErrorResponse(error: unknown, route: string, actorId: string): NextResponse {
  if (error instanceof AuthorizationError || error instanceof PatientNotFoundError) {
    return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
  }
  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: error.issues[0]?.message ?? "Dados inválidos.",
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      },
      422,
    );
  }
  logger.error("Unhandled error in patients/[id]/chart-access API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
}

/** `GET`: where the patient search sends this clinician (spec 03, D5). Reads no chart content. */
export async function GET(request: NextRequest, context: ChartAccessRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const { id } = await context.params;
    const access = await getChartAccessStatus(scope, actor, id);
    return jsonResponse({ data: access }, 200);
  } catch (error: unknown) {
    return chartAccessErrorResponse(error, "GET /api/v1/patients/[id]/chart-access", actor.userId);
  }
}

/** `POST { reasonCode, reasonNote? }`: opens the chart until the end of the clinic day, audited. */
export async function POST(request: NextRequest, context: ChartAccessRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } }, 400);
  }

  try {
    const { id } = await context.params;
    const fields = typeof body === "object" && body !== null ? body : {};
    const input = grantChartAccessSchema.parse({ ...fields, patientId: id });
    const grant = await grantChartAccess(scope, actor, input, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: { grantId: grant.grantId, expiresAt: grant.expiresAt.toISOString() } }, 201);
  } catch (error: unknown) {
    return chartAccessErrorResponse(error, "POST /api/v1/patients/[id]/chart-access", actor.userId);
  }
}
