import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata, getCurrentActor } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  ReferralAlreadyResolvedError,
  referralIdParamSchema,
  ReferralNotFoundError,
  resolveReferral,
  resolveReferralSchema,
} from "@/lib/referrals/referral-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Autenticação obrigatória.",
        },
      },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_JSON",
          message: "Corpo da requisição JSON inválido.",
        },
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const rawParams = await context.params;
    const { id } = referralIdParamSchema.parse(rawParams);
    const parsedBody = resolveReferralSchema.parse(rawBody);
    const clientMeta = extractRequestClientMetadata(request.headers);

    const resolved = await resolveReferral(actor, id, parsedBody, clientMeta);

    return NextResponse.json(
      { data: resolved },
      { status: 200, headers: NO_STORE_HEADERS },
    );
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
            message: "Dados de resolução do encaminhamento inválidos.",
            issues: formatZodIssues(error),
          },
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (error instanceof ReferralNotFoundError) {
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

    if (error instanceof ReferralAlreadyResolvedError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.userMessagePtBr,
          },
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    logger.error("Failed to resolve internal referral", {
      userId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Erro interno ao resolver encaminhamento interno.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
