import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { examOrderIdParamSchema } from "@/lib/clinical/exam-orders-service";
import {
  getExamResultEntry,
  recordExamResultValues,
  recordExamResultValuesSchema,
} from "@/lib/clinical/exam-result-values-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface ResultValuesRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** `GET`: the lab result table of an exam order (spec 04, D4): panel, default ranges, current values. */
export const GET = apiHandler(
  "GET /api/v1/exam-orders/[id]/result-values",
  async (request: NextRequest, context: ResultValuesRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const entry = await getExamResultEntry(
      tenant.scope,
      tenant.actor,
      examOrderIdParamSchema.parse(id),
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: entry }, { status: 200, headers: NO_STORE_HEADERS });
  },
);

/** `POST`: records the values the doctor typed; an identical resubmission writes nothing. */
export const POST = apiHandler(
  "POST /api/v1/exam-orders/[id]/result-values",
  async (request: NextRequest, context: ResultValuesRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const { id } = await context.params;
    const entry = await recordExamResultValues(
      tenant.scope,
      tenant.actor,
      examOrderIdParamSchema.parse(id),
      recordExamResultValuesSchema.parse(body),
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json({ data: entry }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Valores do exame inválidos." },
);
