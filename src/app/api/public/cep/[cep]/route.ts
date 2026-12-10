import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { PUBLIC_RATE_LIMITS, withPublicRateLimit } from "@/lib/rate-limit/public-route";
import { stripNonDigits } from "@/lib/validators/br";

const VIACEP_TIMEOUT_MS = 4000;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const cepParamSchema = z
  .string()
  .trim()
  .transform(stripNonDigits)
  .refine((value) => /^\d{8}$/.test(value), {
    message: "CEP inválido. Informe 8 dígitos.",
  });

const viaCepErrorResponseSchema = z.object({
  erro: z.union([z.literal(true), z.literal("true")]),
});

const viaCepSuccessResponseSchema = z.object({
  cep: z.string().optional(),
  logradouro: z.string().default(""),
  bairro: z.string().default(""),
  localidade: z.string().default(""),
  uf: z.string().default(""),
  ibge: z.string().default(""),
});

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

interface PublicCepRouteContext {
  readonly params: Promise<{ readonly cep: string }>;
}

async function lookupCep(
  _request: NextRequest,
  context: PublicCepRouteContext,
): Promise<NextResponse> {
  const { cep: rawCep } = await context.params;
  const parsedCep = cepParamSchema.safeParse(rawCep);

  if (!parsedCep.success) {
    return jsonResponse(
      {
        error: {
          code: "INVALID_CEP",
          message: "CEP inválido. Informe 8 dígitos.",
        },
      },
      400,
    );
  }

  const digits = parsedCep.data;

  try {
    const upstream = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(VIACEP_TIMEOUT_MS),
    });

    if (!upstream.ok) {
      return jsonResponse(
        {
          error: {
            code: "VIACEP_UNAVAILABLE",
            message: "Não foi possível consultar o CEP no momento.",
          },
        },
        502,
      );
    }

    const payload: unknown = await upstream.json();

    if (viaCepErrorResponseSchema.safeParse(payload).success) {
      return jsonResponse(
        {
          error: {
            code: "CEP_NOT_FOUND",
            message: "CEP não encontrado.",
          },
        },
        404,
      );
    }

    const parsedPayload = viaCepSuccessResponseSchema.safeParse(payload);
    if (!parsedPayload.success) {
      return jsonResponse(
        {
          error: {
            code: "VIACEP_INVALID_RESPONSE",
            message: "Resposta inválida do serviço de CEP.",
          },
        },
        502,
      );
    }

    return jsonResponse(
      {
        cep: digits,
        street: parsedPayload.data.logradouro,
        neighborhood: parsedPayload.data.bairro,
        city: parsedPayload.data.localidade,
        uf: parsedPayload.data.uf,
        ibgeCode: parsedPayload.data.ibge,
      },
      200,
    );
  } catch (error: unknown) {
    logger.warn("ViaCEP upstream lookup failed", {
      route: "GET /api/public/cep/[cep]",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return jsonResponse(
      {
        error: {
          code: "VIACEP_TIMEOUT",
          message: "Serviço de consulta de CEP indisponível no momento.",
        },
      },
      502,
    );
  }
}

export const GET = withPublicRateLimit(PUBLIC_RATE_LIMITS.cepLookup, lookupCep);
