import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { apiHandler } from "@/lib/http/api-handler";
import { startImmunotherapyCourseInputSchema } from "@/lib/immunotherapy/immunotherapy-schemas";
import {
  listImmunotherapyCourses,
  startImmunotherapyCourse,
} from "@/lib/immunotherapy/immunotherapy-service";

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

/** `GET`: the patient's immunotherapy courses with their doses and reactions (doctors only). */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/immunotherapy-courses",
  async (request: NextRequest, context: RouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const result = await listImmunotherapyCourses(
      tenant.scope,
      tenant.actor,
      id,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: result }, 200);
  },
);

/** `POST`: starts an immunotherapy course for the patient (spec 04, D7). */
export const POST = apiHandler(
  "POST /api/v1/patients/[id]/immunotherapy-courses",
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
    const course = await startImmunotherapyCourse(
      tenant.scope,
      tenant.actor,
      id,
      startImmunotherapyCourseInputSchema.parse(json.body),
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: course }, 201);
  },
);
