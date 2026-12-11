import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { removeReportImage } from "@/lib/clinical/report-images/report-images-service";
import { apiHandler } from "@/lib/http/api-handler";

interface ImageRouteContext {
  readonly params: Promise<{ readonly id: string; readonly imageId: string }>;
}

/** `DELETE`: removes one image from the draft's report (review N4); answers the report's images. */
export const DELETE = apiHandler(
  "DELETE /api/v1/clinical-records/[id]/images/[imageId]",
  async (request: NextRequest, context: ImageRouteContext) => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id, imageId } = await context.params;
    const images = await removeReportImage(
      tenant.scope,
      tenant.actor,
      id,
      imageId,
      extractRequestClientMetadata(request.headers),
    );
    return NextResponse.json(
      { data: images },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  },
);
