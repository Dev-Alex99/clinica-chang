import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";
import {
  OnboardingLinkInvalidError,
  submitOnboardingRegistration,
  validateOnboardingToken,
} from "@/lib/onboarding/onboarding-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function handlePublicOnboardingError(error: unknown, route: string): NextResponse {
  if (error instanceof OnboardingLinkInvalidError) {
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
          message: "Verifique os campos informados.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      422,
    );
  }

  logger.error("Unhandled error in public onboarding API route", {
    route,
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar o pré-cadastro.",
      },
    },
    500,
  );
}

interface PublicOnboardingRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

async function viewOnboarding(
  _request: NextRequest,
  context: PublicOnboardingRouteContext,
): Promise<NextResponse> {
  try {
    const { token } = await context.params;
    const validated = await validateOnboardingToken(token);
    return jsonResponse({ data: validated }, 200);
  } catch (error: unknown) {
    return handlePublicOnboardingError(error, "GET /api/public/cadastro/[token]");
  }
}

async function submitOnboarding(
  request: NextRequest,
  context: PublicOnboardingRouteContext,
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
      400,
    );
  }

  try {
    const { token } = await context.params;
    const clientMeta = extractRequestClientMetadata(request.headers);
    const result = await submitOnboardingRegistration(token, body, clientMeta);

    return jsonResponse(
      {
        data: {
          status: result.status,
          message: result.message,
        },
      },
      result.status === "CREATED" ? 201 : 200,
    );
  } catch (error: unknown) {
    return handlePublicOnboardingError(error, "POST /api/public/cadastro/[token]");
  }
}

export const GET = withPublicRateLimit(PUBLIC_RATE_LIMITS.onboardingView, viewOnboarding);
export const POST = withPublicRateLimit(PUBLIC_RATE_LIMITS.onboardingSubmit, submitOnboarding);
