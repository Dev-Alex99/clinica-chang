import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ZodError, z } from "zod";
import { getCurrentActor } from "@/lib/auth/session";
import {
  searchAllergens,
  searchConditions,
  searchExams,
  searchMedications,
} from "@/lib/catalogs/br-clinical-catalogs";
import { logger } from "@/lib/logger";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const CACHEABLE_PRIVATE_HEADERS = {
  "Cache-Control": "private, max-age=300",
} as const;

const autocompleteQuerySchema = z.object({
  type: z.enum(["medications", "exams", "allergens", "conditions"]),
  q: z.string().trim().max(120).optional().default(""),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

function errorJsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const actor = await getCurrentActor();
  if (actor === null) {
    return errorJsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Autenticação necessária." } },
      401,
    );
  }

  try {
    const rawQuery: Record<string, string> = {};
    request.nextUrl.searchParams.forEach((value, key) => {
      rawQuery[key] = value;
    });

    const { type, q, limit } = autocompleteQuerySchema.parse(rawQuery);

    let items: readonly unknown[];
    switch (type) {
      case "medications":
        items = searchMedications(q, limit);
        break;
      case "exams":
        items = searchExams(q, limit);
        break;
      case "allergens":
        items = searchAllergens(q, limit);
        break;
      case "conditions":
        items = searchConditions(q, limit);
        break;
    }

    return NextResponse.json(
      { items },
      { status: 200, headers: CACHEABLE_PRIVATE_HEADERS },
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return errorJsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Parâmetros de busca inválidos.",
            details: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
        422,
      );
    }

    logger.error("Unhandled error in catalog/autocomplete API route", {
      route: "GET /api/v1/catalog/autocomplete",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return errorJsonResponse(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Erro interno ao consultar o catálogo clínico.",
        },
      },
      500,
    );
  }
}
