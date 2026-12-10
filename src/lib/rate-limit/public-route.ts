import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import type { RateLimitRule, RateLimitStore } from "./rate-limit-store";
import { getRateLimitStore, rateLimitKey } from "./rate-limit-store";

export interface PublicRateLimitPolicy extends RateLimitRule {
  /** Route identity, also the counter namespace, e.g. `POST /api/public/termo/[token]/sign`. */
  readonly route: string;
}

const MINUTE_MS = 60_000;

/** Initial per-IP limits for the public routes (spec 01, "Rate limit de las rutas públicas"). */
export const PUBLIC_RATE_LIMITS = {
  onboardingView: { route: "GET /api/public/cadastro/[token]", maxRequests: 30, windowMs: 10 * MINUTE_MS },
  onboardingSubmit: { route: "POST /api/public/cadastro/[token]", maxRequests: 5, windowMs: 10 * MINUTE_MS },
  consentView: { route: "GET /api/public/termo/[token]", maxRequests: 30, windowMs: 10 * MINUTE_MS },
  consentSign: { route: "POST /api/public/termo/[token]/sign", maxRequests: 5, windowMs: 10 * MINUTE_MS },
  documentShareView: { route: "GET /api/public/documento/[token]", maxRequests: 10, windowMs: 10 * MINUTE_MS },
  documentShareDownload: {
    route: "POST /api/public/documento/[token]/download",
    maxRequests: 10,
    windowMs: 10 * MINUTE_MS,
  },
  cepLookup: { route: "GET /api/public/cep/[cep]", maxRequests: 30, windowMs: MINUTE_MS },
  tvPairing: { route: "POST /api/public/painel/pair", maxRequests: 10, windowMs: 10 * MINUTE_MS },
} as const satisfies Record<string, PublicRateLimitPolicy>;

export const RATE_LIMITED_MESSAGE = "Muitas tentativas. Aguarde alguns minutos e tente novamente.";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

type PublicRouteHandler<TArgs extends readonly unknown[]> = (
  request: NextRequest,
  ...rest: TArgs
) => Promise<NextResponse>;

const PUBLIC_RATE_LIMIT_POLICY = Symbol("publicRateLimitPolicy");

type RateLimitedHandler<TArgs extends readonly unknown[]> = PublicRouteHandler<TArgs> & {
  readonly [PUBLIC_RATE_LIMIT_POLICY]: PublicRateLimitPolicy;
};

/** True when `value` is a route handler produced by {@link withPublicRateLimit}. */
export function isPublicRateLimited(value: unknown): boolean {
  return typeof value === "function" && PUBLIC_RATE_LIMIT_POLICY in value;
}

/**
 * Wraps a public route handler with a per-IP limit kept in the shared {@link RateLimitStore}.
 * Over the limit it answers 429 with `Retry-After`, and logs the route and counter, never the IP.
 */
export function withPublicRateLimit<TArgs extends readonly unknown[]>(
  policy: PublicRateLimitPolicy,
  handler: PublicRouteHandler<TArgs>,
  resolveStore: () => RateLimitStore = getRateLimitStore,
): RateLimitedHandler<TArgs> {
  const limited = async (request: NextRequest, ...rest: TArgs): Promise<NextResponse> => {
    const { ipAddress } = extractRequestClientMetadata(request.headers);

    const key = rateLimitKey(policy.route, ipAddress ?? "unknown");
    const decision = await Promise.resolve()
      .then(() => resolveStore().consume(key, policy))
      .catch((error: unknown) => {
        logger.error("Rate limit store unavailable", {
          route: policy.route,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return null;
      });

    if (decision === null) {
      return NextResponse.json(
        { error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    if (!decision.allowed) {
      logger.warn("Public route rate limit exceeded", {
        route: policy.route,
        count: decision.count,
        maxRequests: policy.maxRequests,
        windowMs: policy.windowMs,
      });
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE } },
        {
          status: 429,
          headers: { ...NO_STORE_HEADERS, "Retry-After": String(decision.retryAfterSeconds) },
        },
      );
    }

    return handler(request, ...rest);
  };

  return Object.assign(limited, { [PUBLIC_RATE_LIMIT_POLICY]: policy });
}
