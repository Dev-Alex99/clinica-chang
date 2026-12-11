import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { ReportImageValidationError } from "@/lib/clinical/report-images/report-image-errors";
import { arrangeReportImagesSchema } from "@/lib/clinical/report-images/report-image-schemas";
import type { ReportImageUpload } from "@/lib/clinical/report-images/report-image-schemas";
import {
  addReportImages,
  arrangeReportImages,
  listReportImages,
} from "@/lib/clinical/report-images/report-images-service";
import { apiHandler } from "@/lib/http/api-handler";
import { checkMutationRequest, UPLOAD_BODY_LIMIT_BYTES } from "@/lib/http/request-guard";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface ImagesRouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/** `GET`: the images of the record's report, in order, and whether the signature froze them. */
export const GET = apiHandler(
  "GET /api/v1/clinical-records/[id]/images",
  async (request: NextRequest, context: ImagesRouteContext) => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { id } = await context.params;
    const images = await listReportImages(
      tenant.scope,
      tenant.actor,
      id,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: images }, 200);
  },
);

/** `POST` (multipart, one or more `files`): adds the images after the report's last one. */
export const POST = apiHandler(
  "POST /api/v1/clinical-records/[id]/images",
  async (request: NextRequest, context: ImagesRouteContext) => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const rejection = checkMutationRequest(
      request.method,
      request.headers,
      UPLOAD_BODY_LIMIT_BYTES,
    );
    if (rejection !== null) {
      return jsonResponse(
        { error: { code: rejection.code, message: rejection.message } },
        rejection.status,
      );
    }
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse(
        {
          error: { code: "INVALID_MULTIPART", message: "Requisição multipart/form-data inválida." },
        },
        400,
      );
    }
    const files: ReportImageUpload[] = [];
    for (const entry of formData.getAll("files")) {
      if (!(entry instanceof File)) {
        throw new ReportImageValidationError(
          "REPORT_IMAGE_INVALID",
          "Envie as imagens no campo 'files'.",
        );
      }
      files.push({
        fileName: entry.name || "imagem",
        mimeType: entry.type,
        data: new Uint8Array(await entry.arrayBuffer()),
      });
    }
    const { id } = await context.params;
    const added = await addReportImages(
      tenant.scope,
      tenant.actor,
      id,
      files,
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: added }, 201);
  },
);

/** `PUT`: the whole arrangement (order, captions, choice for the PDF) of the report's images. */
export const PUT = apiHandler(
  "PUT /api/v1/clinical-records/[id]/images",
  async (request: NextRequest, context: ImagesRouteContext) => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição JSON inválido." } },
        400,
      );
    }
    const { id } = await context.params;
    const arranged = await arrangeReportImages(
      tenant.scope,
      tenant.actor,
      id,
      arrangeReportImagesSchema.parse(body),
      extractRequestClientMetadata(request.headers),
    );
    return jsonResponse({ data: arranged }, 200);
  },
  { validationMessage: "Organização das imagens inválida." },
);
