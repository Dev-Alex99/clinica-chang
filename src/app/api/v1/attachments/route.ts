import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { ATTACHMENT_CATEGORIES } from "@/db/schema/enums";
import { checkMutationRequest, UPLOAD_BODY_LIMIT_BYTES } from "@/lib/http/request-guard";
import type { AttachmentCategory } from "@/db/schema/enums";
import {
  AttachmentNotFoundError,
  AttachmentPatientNotFoundError,
  AttachmentTooLargeError,
  AttachmentUnsupportedMediaTypeError,
  AttachmentValidationError,
  listAttachments,
  listAttachmentsFilterSchema,
  uploadAttachment,
} from "@/lib/attachments/attachment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handleAttachmentRouteError(
  error: unknown,
  route: string,
  actorId: string,
): NextResponse {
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
          message: "Dados de anexo inválidos.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

  if (
    error instanceof AttachmentValidationError ||
    error instanceof AttachmentTooLargeError ||
    error instanceof AttachmentUnsupportedMediaTypeError ||
    error instanceof AttachmentNotFoundError ||
    error instanceof AttachmentPatientNotFoundError
  ) {
    return jsonResponse(
      { error: { code: error.code, message: error.userMessagePtBr } },
      error.statusCode,
    );
  }

  logger.error("Unhandled error in attachments API route", {
    route,
    actorId,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar o anexo.",
      },
    },
    500,
  );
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

export async function GET(request: NextRequest): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  try {
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const parsedFilter = listAttachmentsFilterSchema.parse(rawQuery);
    const clientMeta = extractRequestClientMetadata(request.headers);
    const items = await listAttachments(actor, parsedFilter, clientMeta);

    return jsonResponse({ data: items }, 200);
  } catch (error: unknown) {
    return handleAttachmentRouteError(error, "GET /api/v1/attachments", actor.userId);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  const rejection = checkMutationRequest(request.method, request.headers, UPLOAD_BODY_LIMIT_BYTES);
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

  try {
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
  } catch (error: unknown) {
    return handleAttachmentRouteError(error, "POST /api/v1/attachments", actor.userId);
  }
}
