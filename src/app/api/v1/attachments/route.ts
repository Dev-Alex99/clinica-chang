import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ATTACHMENT_CATEGORIES } from "@/db/schema/enums";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { checkMutationRequest, UPLOAD_BODY_LIMIT_BYTES } from "@/lib/http/request-guard";
import type { AttachmentCategory } from "@/db/schema/enums";
import {
  AttachmentValidationError,
  listAttachments,
  listAttachmentsFilterSchema,
  uploadAttachment,
} from "@/lib/attachments/attachment-service";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function parseOptionalStringField(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isAttachmentCategory(value: string): value is AttachmentCategory {
  return (ATTACHMENT_CATEGORIES as readonly string[]).includes(value);
}

export const GET = apiHandler(
  "GET /api/v1/attachments",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedFilter = listAttachmentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const items = await listAttachments(scope, actor, parsedFilter, clientMeta);

    return jsonResponse({ data: items }, 200);
  },
  { validationMessage: "Dados de anexo inválidos." },
);

export const POST = apiHandler(
  "POST /api/v1/attachments",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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
          error: {
            code: "INVALID_MULTIPART",
            message: "Requisição multipart/form-data inválida.",
          },
        },
        400,
      );
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw new AttachmentValidationError("Arquivo obrigatório no campo 'file'.");
    }

    const patientId = parseOptionalStringField(formData, "patientId");
    if (patientId === undefined) {
      throw new AttachmentValidationError("ID de paciente obrigatório.");
    }

    const encounterId = parseOptionalStringField(formData, "encounterId");
    const clinicalRecordId = parseOptionalStringField(formData, "clinicalRecordId");
    const rawCategory = parseOptionalStringField(formData, "category");

    let category: AttachmentCategory | undefined;
    if (rawCategory !== undefined) {
      if (!isAttachmentCategory(rawCategory)) {
        throw new AttachmentValidationError("Categoria de anexo inválida.");
      }
      category = rawCategory;
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const data = new Uint8Array(arrayBuffer);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const created = await uploadAttachment(
      scope,
      actor,
      {
        patientId,
        encounterId,
        clinicalRecordId,
        category,
        fileName: fileEntry.name || "anexo",
        mimeType: fileEntry.type,
        data,
      },
      clientMeta,
    );

    return jsonResponse({ data: created }, 201);
  },
  { validationMessage: "Dados de anexo inválidos." },
);
