import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  extractRequestClientMetadata,
  findSessionIdentity,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import type { RateLimitDecision, RateLimitRule, RateLimitStore } from "./rate-limit-store";
import { getRateLimitStore, PLATFORM_RATE_LIMIT_SCOPE, rateLimitKey } from "./rate-limit-store";

/** Limits of a public route that is not addressed by a token. */
export interface PublicRateLimitPolicy {
  /** Route identity, also the counter namespace, e.g. `GET /api/public/cep/[cep]`. */
  readonly route: string;
  /** Counted per client IP. */
  readonly perIp: RateLimitRule;
  /** When set, a request with a valid staff session counts against its user instead of its IP. */
  readonly perStaffUser?: RateLimitRule;
  readonly perToken?: never;
}

/** Limits of a public route addressed by a `[token]` path segment. */
export interface TokenRateLimitPolicy {
  /** Route identity, also the counter namespace, e.g. `POST /api/public/termo/[token]/sign`. */
  readonly route: string;
  /** Counted per token: the attempts one link (one patient) may make. */
  readonly perToken: RateLimitRule;
  /** Counted per client IP: a broad ceiling against mass abuse, shared by everyone behind one IP. */
  readonly perIp: RateLimitRule;
}

type AnyPublicRateLimitPolicy = PublicRateLimitPolicy | TokenRateLimitPolicy;

const MINUTE_MS = 60_000;
const TEN_MINUTES_MS = 10 * MINUTE_MS;

/**
 * Limits of the public routes (spec 01, "Rate limit de las rutas públicas", and ticket 16).
 *
 * Every patient at the clinic signs the TCLE or pre-registers through the same Wi-Fi, so they
 * share one public IP. Token routes are therefore limited per token (one link, one patient), and
 * the per-IP limit is only a ceiling sized for a busy clinic: twenty patients in ten minutes, each
 * loading the page a few times and submitting up to three times, stay well below it. Tokens are
 * unguessable, so the IP ceiling guards the database against floods, not against enumeration.
 * The values and their rationale are documented in `docs/07-arquitectura-y-api.md` §4.2.
 */
export const PUBLIC_RATE_LIMITS = {
  onboardingView: {
    route: "GET /api/public/cadastro/[token]",
    perToken: { maxRequests: 30, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 300, windowMs: TEN_MINUTES_MS },
  },
  onboardingSubmit: {
    route: "POST /api/public/cadastro/[token]",
    perToken: { maxRequests: 5, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 60, windowMs: TEN_MINUTES_MS },
  },
  consentView: {
    route: "GET /api/public/termo/[token]",
    perToken: { maxRequests: 30, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 300, windowMs: TEN_MINUTES_MS },
  },
  consentSign: {
    route: "POST /api/public/termo/[token]/sign",
    perToken: { maxRequests: 5, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 60, windowMs: TEN_MINUTES_MS },
  },
  documentShareView: {
    route: "GET /api/public/documento/[token]",
    perToken: { maxRequests: 10, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 100, windowMs: TEN_MINUTES_MS },
  },
  documentShareDownload: {
    route: "POST /api/public/documento/[token]/download",
    perToken: { maxRequests: 10, windowMs: TEN_MINUTES_MS },
    perIp: { maxRequests: 100, windowMs: TEN_MINUTES_MS },
  },
  cepLookup: {
    route: "GET /api/public/cep/[cep]",
    perIp: { maxRequests: 60, windowMs: MINUTE_MS },
    perStaffUser: { maxRequests: 30, windowMs: MINUTE_MS },
  },
  tvPairing: {
    route: "POST /api/public/painel/pair",
    perIp: { maxRequests: 10, windowMs: TEN_MINUTES_MS },
  },
} as const satisfies Record<string, AnyPublicRateLimitPolicy>;

export const RATE_LIMITED_MESSAGE = "Muitas tentativas. Aguarde alguns minutos e tente novamente.";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

type PublicRouteHandler<TArgs extends readonly unknown[]> = (
  request: NextRequest,
  ...rest: TArgs
) => Promise<NextResponse>;

export interface TokenRouteContext {
  readonly params: Promise<{ readonly token: string }>;
}

const PUBLIC_RATE_LIMIT_POLICY = Symbol("publicRateLimitPolicy");

type RateLimitedHandler<TArgs extends readonly unknown[]> = PublicRouteHandler<TArgs> & {
  readonly [PUBLIC_RATE_LIMIT_POLICY]: AnyPublicRateLimitPolicy;
};

/** Which counter a request is charged to; logged on a 429 instead of the subject itself. */
type RateLimitScope = "ip" | "token" | "staffUser";

interface RateLimitCharge {
  readonly scope: RateLimitScope;
  /** Raw subject (IP, token, user id); only ever stored hashed together with the route. */
  readonly subject: string;
  readonly rule: RateLimitRule;
}

interface RateLimitOutcome {
  readonly scope: RateLimitScope;
  readonly rule: RateLimitRule;
  readonly decision: RateLimitDecision;
}

/** True when `value` is a handler produced by {@link withPublicRateLimit} or {@link withTokenRateLimit}. */
export function isPublicRateLimited(value: unknown): boolean {
  return typeof value === "function" && PUBLIC_RATE_LIMIT_POLICY in value;
}

function clientIp(request: NextRequest): string {
  return extractRequestClientMetadata(request.headers).ipAddress ?? "unknown";
}

/** Charges each counter in order and stops at the first one over its limit. */
async function charge(
  store: RateLimitStore,
  route: string,
  charges: readonly RateLimitCharge[],
): Promise<RateLimitOutcome | null> {
  for (const { scope, subject, rule } of charges) {
    // Charged before the token is resolved to a clinic, so these are platform-wide counters.
    const key = rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, `${route} per ${scope}`, subject);
    const decision = await store.consume(key, rule);
    if (!decision.allowed) {
      return { scope, rule, decision };
    }
  }
  return null;
}

function rateLimitedResponse(route: string, outcome: RateLimitOutcome): NextResponse {
  logger.warn("Public route rate limit exceeded", {
    route,
    scope: outcome.scope,
    count: outcome.decision.count,
    maxRequests: outcome.rule.maxRequests,
    windowMs: outcome.rule.windowMs,
  });
  return NextResponse.json(
    { error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE } },
    {
      status: 429,
      headers: { ...NO_STORE_HEADERS, "Retry-After": String(outcome.decision.retryAfterSeconds) },
    },
  );
}

function limit<TArgs extends readonly unknown[]>(
  policy: AnyPublicRateLimitPolicy,
  resolveCharges: (request: NextRequest, rest: TArgs) => Promise<readonly RateLimitCharge[]>,
  handler: PublicRouteHandler<TArgs>,
  resolveStore: () => RateLimitStore,
): RateLimitedHandler<TArgs> {
  const limited = async (request: NextRequest, ...rest: TArgs): Promise<NextResponse> => {
    const result = await Promise.resolve()
      .then(async () => {
        const charges = await resolveCharges(request, rest);
        return { outcome: await charge(resolveStore(), policy.route, charges) };
      })
      .catch((error: unknown) => {
        logger.error("Rate limit store unavailable", {
          route: policy.route,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return null;
      });

    if (result === null) {
      return NextResponse.json(
        { error: { code: "INTERNAL_ERROR", message: "Erro interno ao processar a solicitação." } },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    if (result.outcome !== null) {
      return rateLimitedResponse(policy.route, result.outcome);
    }

    return handler(request, ...rest);
  };

  return Object.assign(limited, { [PUBLIC_RATE_LIMIT_POLICY]: policy });
}

/** User id of a valid staff session on the request, or `null` for an anonymous visitor. */
async function staffUserId(request: NextRequest): Promise<string | null> {
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (sessionToken === undefined) {
    return null;
  }
  // Per account, whatever clinic the session works in.
  const identity = await findSessionIdentity(sessionToken);
  return identity?.userId ?? null;
}

/**
 * Wraps a public route handler with the limits of `policy`, kept in the shared {@link RateLimitStore}.
 * A request is counted per client IP or, when the policy has `perStaffUser` and the request carries
 * a valid staff session, per user instead. Over the limit it answers 429 with `Retry-After`, and
 * logs the route, scope and counter, never the IP or the user.
 */
export function withPublicRateLimit<TArgs extends readonly unknown[]>(
  policy: PublicRateLimitPolicy,
  handler: PublicRouteHandler<TArgs>,
  resolveStore: () => RateLimitStore = getRateLimitStore,
): RateLimitedHandler<TArgs> {
  const { perStaffUser } = policy;
  return limit<TArgs>(
    policy,
    async (request) => {
      if (perStaffUser !== undefined) {
        const userId = await staffUserId(request);
        if (userId !== null) {
          return [{ scope: "staffUser", subject: userId, rule: perStaffUser }];
        }
      }
      return [{ scope: "ip", subject: clientIp(request), rule: policy.perIp }];
    },
    handler,
    resolveStore,
  );
}

/**
 * Wraps a public route addressed by `[token]` with a broad per-IP ceiling and a per-token limit,
 * so patients sharing the clinic's IP do not exhaust each other's attempts. Same 429 contract as
 * {@link withPublicRateLimit}; the token is stored only hashed and never logged.
 */
export function withTokenRateLimit(
  policy: TokenRateLimitPolicy,
  handler: PublicRouteHandler<[TokenRouteContext]>,
  resolveStore: () => RateLimitStore = getRateLimitStore,
): RateLimitedHandler<[TokenRouteContext]> {
  return limit<[TokenRouteContext]>(
    policy,
    async (request, [context]) => {
      const { token } = await context.params;
      return [
        { scope: "ip", subject: clientIp(request), rule: policy.perIp },
        { scope: "token", subject: token, rule: policy.perToken },
      ];
    },
    handler,
    resolveStore,
  );
}
