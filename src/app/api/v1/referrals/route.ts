import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { AuthorizationError } from "@/lib/auth/rbac";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createReferral,
  createReferralSchema,
  listReferrals,
  listReferralsQuerySchema,
  ReferralValidationError,
} from "@/lib/referrals/referral-service";
import { apiHandler } from "@/lib/http/api-handler";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    if ("code" in error.cause && typeof error.cause.code === "string") {
      return error.cause.code;
    }
  }
  return undefined;
}

function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export const GET = apiHandler(
  "GET /api/v1/referrals",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

    try {
      const rawParams: Record<string, string> = {};
      for (const [key, value] of request.nextUrl.searchParams.entries()) {
        if (value.trim().length > 0) {
          rawParams[key] = value;
        }
      }

      const parsedQuery = listReferralsQuerySchema.parse(rawParams);
      const items = await listReferrals(
        scope,
        actor,
        parsedQuery,
        extractRequestClientMetadata(request.headers),
      );

      return NextResponse.json({ data: items }, { status: 200, headers: NO_STORE_HEADERS });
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
              message: "Parâmetros de consulta inválidos.",
              issues: formatZodIssues(error),
            },
          },
          { status: 422, headers: NO_STORE_HEADERS },
        );
      }

      throw error;
    }
  },
);

export const POST = apiHandler(
  "POST /api/v1/referrals",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const { actor, scope } = tenant;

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
      const parsedBody = createReferralSchema.parse(rawBody);
      const clientMeta = extractRequestClientMetadata(request.headers);
      const created = await createReferral(scope, actor, parsedBody, clientMeta);

      return NextResponse.json({ data: created }, { status: 201, headers: NO_STORE_HEADERS });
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
              message: "Dados do encaminhamento interno inválidos.",
              issues: formatZodIssues(error),
            },
          },
          { status: 422, headers: NO_STORE_HEADERS },
        );
      }

      if (error instanceof PatientNotFoundError) {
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

      if (error instanceof ReferralValidationError) {
        return NextResponse.json(
          {
            error: {
              code: error.code,
              message: error.userMessagePtBr,
            },
          },
          { status: 422, headers: NO_STORE_HEADERS },
        );
      }

      if (extractPgErrorCode(error) === "23503") {
        return NextResponse.json(
          {
            error: {
              code: "INVALID_REFERENCE",
              message:
                "Referência inválida: paciente, atendimento, especialidade ou profissional não encontrado.",
            },
          },
          { status: 422, headers: NO_STORE_HEADERS },
        );
      }

      throw error;
    }
  },
);
