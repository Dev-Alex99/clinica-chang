import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";
import { exportPatientPrivacyDeclarationPdf } from "@/lib/privacy/art19-declaration-pdf";

interface PrivacyDeclarationRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

/**
 * LGPD Art. 19, II complete administrative declaration PDF (ADMIN or active-CRM DOCTOR).
 * Contains zero clinical, medical, or psychology content.
 */
export const GET = apiHandler(
  "GET /api/v1/patients/[id]/privacy-declaration",
  async (request: NextRequest, context: PrivacyDeclarationRouteContext): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }

    const { id } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);
    const { pdfBytes, filename } = await exportPatientPrivacyDeclarationPdf(
      tenant.scope,
      tenant.actor,
      id,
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
  },
  { validationMessage: "Identificador de paciente inválido." },
);
