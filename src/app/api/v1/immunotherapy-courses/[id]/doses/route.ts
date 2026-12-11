import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import { recordImmunotherapyDose } from "@/lib/immunotherapy/immunotherapy-dose-service";
import { recordImmunotherapyDoseInputSchema } from "@/lib/immunotherapy/immunotherapy-schemas";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

async function readJson(
  request: NextRequest,
): Promise<{ readonly ok: true; readonly body: unknown } | { readonly ok: false }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false };
  }
}

const INVALID_JSON = {
  error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." },
};

/** `POST`: records an application of the course in the doctor's consultation (spec 04, D7). */
export const POST = apiHandler(
  "POST /api/v1/immunotherapy-courses/[id]/doses",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const json = await readJson(request);
    if (!json.ok) {
      return jsonResponse(INVALID_JSON, 400);
    }
    const { id } = await context.params;
    const dose = await recordImmunotherapyDose(
      tenant.scope,
      tenant.actor,
      id,
      recordImmunotherapyDoseInputSchema.parse(json.body),
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: dose }, 201);
  },
);
