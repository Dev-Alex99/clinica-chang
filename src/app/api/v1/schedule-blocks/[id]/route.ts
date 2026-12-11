import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import {
  CalendarScheduleBlockNotFoundError,
  deleteScheduleBlock,
  scheduleBlockEntryIdParamSchema,
} from "@/lib/schedules/schedule-blocks-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export const DELETE = apiHandler(
  "DELETE /api/v1/schedule-blocks/[id]",
  async (
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const rawParams = await context.params;
      const { id } = scheduleBlockEntryIdParamSchema.parse(rawParams);
      const clientMeta = extractRequestClientMetadata(request.headers);

      const deleted = await deleteScheduleBlock(scope, actor, id, clientMeta);

      return NextResponse.json({ data: deleted }, { status: 200, headers: NO_STORE_HEADERS });
    } catch (error: unknown) {
      if (error instanceof AuthorizationError) {
        return NextResponse.json(
          {
            error: {
              code: error.code,
              message: error.userMessagePtBr,
            },
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }

      if (error instanceof ZodError) {
        return NextResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Identificador de bloqueio de agenda inválido.",
              issues: formatZodIssues(error),
            },
          },
          { status: 422, headers: NO_STORE_HEADERS },
        );
      }

      if (error instanceof CalendarScheduleBlockNotFoundError) {
        return NextResponse.json(
          {
            error: {
              code: error.code,
              message: error.userMessagePtBr,
            },
          },
          { status: 404, headers: NO_STORE_HEADERS },
        );
      }

      throw error;
    }
  },
);
