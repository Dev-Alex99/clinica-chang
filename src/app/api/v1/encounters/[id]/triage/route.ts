import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { logger } from "@/lib/logger";
import {
  getEncounterTriage,
  recordTriage,
  recordTriageInputSchema,
  TriageLockedError,
  TriageNotAvailableError,
} from "@/lib/triage/triage-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface TriageRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function triageErrorResponse(error: unknown, route: string, actorId: string): NextResponse {
  if (
    error instanceof AuthorizationError ||
    error instanceof ChartAccessReasonRequiredError ||
    error instanceof EncounterNotFoundError ||
    error instanceof TriageNotAvailableError ||
    error instanceof TriageLockedError
  ) {
    return jsonResponse({ error: { code: error.code, message: error.userMessagePtBr } }, error.statusCode);
  }
  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: error.issues[0]?.message ?? "Dados da triagem inválidos.",
          details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      },
      422,
    );
  }
  logger.error("Unhandled error in encounters/[id]/triage API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } }, 500);
}

/** `GET`: the encounter's reception triage (or `null`) and whether head circumference applies. */
export async function GET(request: NextRequest, context: TriageRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  try {
    const { id } = await context.params;
    const result = await getEncounterTriage(scope, actor, id, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: result }, 200);
  } catch (error: unknown) {
    return triageErrorResponse(error, "GET /api/v1/encounters/[id]/triage", actor.userId);
  }
}

/** `PUT`: creates or updates the triage while the patient waits (spec 03, D3). */
export async function PUT(request: NextRequest, context: TriageRouteContext): Promise<NextResponse> {
  const tenant = await requireTenantContext(request);
  if (!tenant.ok) {
    return tenant.response;
  }
  const { actor, scope } = tenant;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } }, 400);
  }
  try {
    const { id } = await context.params;
    const input = recordTriageInputSchema.parse(body);
    const triage = await recordTriage(scope, actor, id, input, extractRequestClientMetadata(request.headers));
    return jsonResponse({ data: triage }, 200);
  } catch (error: unknown) {
    return triageErrorResponse(error, "PUT /api/v1/encounters/[id]/triage", actor.userId);
  }
}
