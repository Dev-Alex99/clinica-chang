import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import { exportPatientIntegralProntuarioJson } from "@/lib/patients/prontuario-export-json";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const exportFormatSchema = z
  .enum(["pdf", "json"], {
    errorMap: () => ({ message: "Formato de exportação inválido. Use pdf ou json." }),
  })
  .default("pdf");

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
      const rawFormat = request.nextUrl.searchParams.get("format");
      const format = exportFormatSchema.parse(
        rawFormat === null || rawFormat.trim().length === 0
          ? undefined
          : rawFormat.trim().toLowerCase(),
      );
      const clientMeta = extractRequestClientMetadata(request.headers);

      if (format === "json") {
        const { jsonString, filename } = await exportPatientIntegralProntuarioJson(
          scope,
          actor,
          patientId,
          clientMeta,
        );

        return new NextResponse(jsonString, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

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
              message: error.issues[0]?.message ?? "Parâmetros de exportação inválidos.",
            },
          },
          422,
        );
      }

      throw error;
    }
  },
);
