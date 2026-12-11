import { createHash } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { getPlatformDb } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import { rateLimitCounters } from "@/db/schema";

/** SHA-256 of (route, subject): the only form in which a rate-limited subject (IP, account) is stored. */
export type RateLimitKey = string & { readonly __brand: "RateLimitKey" };

export interface RateLimitRule {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Requests counted in the current window, including this one. */
  readonly count: number;
  readonly remaining: number;
  /** Seconds until the window resets; 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/** Counts requests per key in fixed windows; implementations must be shared across app instances. */
export interface RateLimitStore {
  consume(key: RateLimitKey, rule: RateLimitRule): Promise<RateLimitDecision>;
}

export interface PostgresRateLimitStoreOptions {
  readonly now?: () => Date;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * How long an expired counter is kept before pruning, measured on the database clock. Pruning
 * never uses the caller's clock: instances (and parallel test files with fake clocks) do not share
 * one, and a caller running ahead would delete counters still live for the others, resetting their
 * limits. The grace absorbs an instance whose clock runs behind the database's.
 */
const PRUNE_GRACE_SECONDS = 60 * 60;

function isRateLimitKey(value: string): value is RateLimitKey {
  return SHA256_HEX.test(value);
}

/**
 * Whose budget a counter spends (spec 02, D12). `platform`: limits that apply before any clinic is
 * known or across clinics (login, account, public routes before locating the clinic). `clinic`:
 * limits inside one clinic, so a noisy clinic never exhausts the others' budget.
 */
export type RateLimitKeyScope =
  { readonly kind: "platform" } | { readonly kind: "clinic"; readonly clinicId: ClinicId };

export const PLATFORM_RATE_LIMIT_SCOPE: RateLimitKeyScope = { kind: "platform" };

export function clinicRateLimitScope(clinicId: ClinicId): RateLimitKeyScope {
  return { kind: "clinic", clinicId };
}

function scopeNamespace(scope: RateLimitKeyScope): string {
  switch (scope.kind) {
    case "platform":
      return "platform";
    case "clinic":
      return `clinic:${scope.clinicId}`;
  }
}

/**
 * Builds the storage key for `subject` (an IP, an account id) on `route` within `scope`, hashing
 * the three together. The same route and subject count separately in each clinic.
 */
export function rateLimitKey(
  scope: RateLimitKeyScope,
  route: string,
  subject: string,
): RateLimitKey {
  const digest = createHash("sha256")
    .update(`${scopeNamespace(scope)}\u0000${route}\u0000${subject}`)
    .digest("hex");
  if (!isRateLimitKey(digest)) {
    throw new Error("Unexpected SHA-256 digest format.");
  }
  return digest;
}

function assertValidRule(rule: RateLimitRule): void {
  if (!Number.isInteger(rule.maxRequests) || rule.maxRequests < 1) {
    throw new RangeError("maxRequests must be a positive integer");
  }
  if (!Number.isInteger(rule.windowMs) || rule.windowMs <= 0) {
    throw new RangeError("windowMs must be a positive integer");
  }
}

/**
 * Deletes counters that expired more than {@link PRUNE_GRACE_SECONDS} before the database's
 * `now()`. Rows another instance is already pruning (or counting) are skipped rather than waited
 * on: concurrent prunes that locked the same rows in different orders used to deadlock, and the
 * aborted one failed the request it was serving.
 */
async function pruneExpiredCounters(db: AppDatabase): Promise<void> {
  const expired = db
    .select({ keyHash: rateLimitCounters.keyHash, windowStart: rateLimitCounters.windowStart })
    .from(rateLimitCounters)
    .where(
      lt(rateLimitCounters.expiresAt, sql`now() - make_interval(secs => ${PRUNE_GRACE_SECONDS})`),
    )
    .for("update", { skipLocked: true });

  await db
    .delete(rateLimitCounters)
    .where(sql`(${rateLimitCounters.keyHash}, ${rateLimitCounters.windowStart}) IN ${expired}`);
}

/**
 * Fixed-window counters in `rate_limit_counters`, incremented with one atomic upsert, so every
 * app instance sees the same count. Each time a key opens a new window, rows that expired more
 * than {@link PRUNE_GRACE_SECONDS} before the database's `now()` are pruned.
 */
export function createPostgresRateLimitStore(
  db: AppDatabase,
  options: PostgresRateLimitStoreOptions = {},
): RateLimitStore {
  const now = options.now ?? (() => new Date());

  return {
    async consume(key, rule) {
      assertValidRule(rule);

      const nowMs = now().getTime();
      const windowStartMs = Math.floor(nowMs / rule.windowMs) * rule.windowMs;
      const windowEndMs = windowStartMs + rule.windowMs;

      const [row] = await db
        .insert(rateLimitCounters)
        .values({
          keyHash: key,
          windowStart: new Date(windowStartMs),
          hits: 1,
          expiresAt: new Date(windowEndMs),
        })
        .onConflictDoUpdate({
          target: [rateLimitCounters.keyHash, rateLimitCounters.windowStart],
          set: { hits: sql`${rateLimitCounters.hits} + 1` },
        })
        .returning({ hits: rateLimitCounters.hits });

      if (row === undefined) {
        throw new Error("Rate limit counter upsert returned no row.");
      }

      if (row.hits === 1) {
        await pruneExpiredCounters(db);
      }

      if (row.hits > rule.maxRequests) {
        return {
          allowed: false,
          count: row.hits,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000)),
        };
      }

      return {
        allowed: true,
        count: row.hits,
        remaining: rule.maxRequests - row.hits,
        retryAfterSeconds: 0,
      };
    },
  };
}

/** Store backed by the application database pool. */
export function getRateLimitStore(): RateLimitStore {
  return createPostgresRateLimitStore(getPlatformDb());
}
