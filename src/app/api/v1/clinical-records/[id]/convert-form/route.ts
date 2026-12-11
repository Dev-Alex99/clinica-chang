import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { convertClinicalRecordForm } from "@/lib/clinical/clinical-record-form-conversion";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface ConvertFormRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/** Converts a legacy draft to its encounter's clinical form, on the doctor's explicit request. */
export const POST = apiHandler(
  "POST /api/v1/clinical-records/[id]/convert-form",
  async (request: NextRequest, context: ConvertFormRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const clientMeta = extractRequestClientMetadata(request.headers);
      const { record, preservedText } = await convertClinicalRecordForm(
        scope,
        actor,
        id,
        clientMeta,
      );
      return jsonResponse({ data: record, preservedText }, 200);
    } catch (error: unknown) {
      if (error instanceof AuthorizationError) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }

      if (error instanceof ZodError) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Prontuário inválido." } },
          422,
        );
      }

      throw error;
    }
  },
);
