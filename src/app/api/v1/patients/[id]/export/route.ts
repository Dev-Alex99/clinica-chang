import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PatientExportRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

export const GET = apiHandler(
  "GET /api/v1/patients/[id]/export",
  async (request: NextRequest, context: PatientExportRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const { id } = await context.params;
      const patientId = patientIdParamSchema.parse(id);
      const clientMeta = extractRequestClientMetadata(request.headers);

      const { pdfBytes, filename } = await exportPatientIntegralProntuarioPdf(
        scope,
        actor,
        patientId,
        clientMeta,
      );

      return new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error: unknown) {
      if (error instanceof AuthorizationError) {
        return jsonResponse(
          { error: { code: error.code, message: error.userMessagePtBr } },
          error.statusCode,
        );
      }

      if (error instanceof ZodError) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Identificador de paciente inválido.",
            },
          },
          422,
        );
      }

      throw error;
    }
  },
);
