export interface RateLimitOptions {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

interface RateLimitBucket {
  timestamps: number[];
  windowMs: number;
}

interface RateLimitStore {
  readonly buckets: Map<string, RateLimitBucket>;
  lastPrunedAt: number;
}

declare global {
  var __clinicaChangRateLimitStore__: RateLimitStore | undefined;
}

const PRUNE_INTERVAL_MS = 60_000;
const MAX_BUCKETS_BEFORE_EAGER_PRUNE = 1_000;

function getRateLimitStore(): RateLimitStore {
  if (globalThis.__clinicaChangRateLimitStore__ === undefined) {
    globalThis.__clinicaChangRateLimitStore__ = {
      buckets: new Map<string, RateLimitBucket>(),
      lastPrunedAt: Date.now(),
    };
  }

  return globalThis.__clinicaChangRateLimitStore__;
}

function pruneExpiredBuckets(store: RateLimitStore, now: number): void {
  for (const [key, bucket] of store.buckets.entries()) {
    const cutoff = now - bucket.windowMs;
    const active = bucket.timestamps.filter((timestamp) => timestamp > cutoff);

    if (active.length === 0) {
      store.buckets.delete(key);
    } else if (active.length !== bucket.timestamps.length) {
      bucket.timestamps = active;
    }
  }

  store.lastPrunedAt = now;
}

/**
 * Enforces an in-memory sliding-window rate limit for `key`.
 *
 * Uses a `globalThis`-backed store so Next.js HMR reloads do not leak or
 * duplicate buckets, and periodically prunes expired keys to keep memory
 * bounded.
 */
export function checkRateLimit(
  key: string,
  options: RateLimitOptions,
): RateLimitResult {
  if (!Number.isInteger(options.maxRequests) || options.maxRequests < 1) {
    throw new RangeError("maxRequests must be a positive integer");
  }

  if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
    throw new RangeError("windowMs must be a positive number");
  }

  const now = Date.now();
  const store = getRateLimitStore();

  if (
    now - store.lastPrunedAt >= PRUNE_INTERVAL_MS ||
    store.buckets.size >= MAX_BUCKETS_BEFORE_EAGER_PRUNE
  ) {
    pruneExpiredBuckets(store, now);
  }

  const windowStart = now - options.windowMs;
  const existing = store.buckets.get(key);
  const activeTimestamps =
    existing !== undefined
      ? existing.timestamps.filter((timestamp) => timestamp > windowStart)
      : [];

  if (activeTimestamps.length >= options.maxRequests) {
    const oldestTimestamp = activeTimestamps[0] ?? now;
    const retryAfterMs = Math.max(0, oldestTimestamp + options.windowMs - now);
    const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));

    store.buckets.set(key, {
      timestamps: activeTimestamps,
      windowMs: options.windowMs,
    });

    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  activeTimestamps.push(now);
  store.buckets.set(key, {
    timestamps: activeTimestamps,
    windowMs: options.windowMs,
  });

  return {
    allowed: true,
    remaining: options.maxRequests - activeTimestamps.length,
    retryAfterSeconds: 0,
  };
}

/**
 * Clears all rate-limit buckets. Intended for test isolation.
 */
export function resetRateLimitStore(): void {
  const store = getRateLimitStore();
  store.buckets.clear();
  store.lastPrunedAt = Date.now();
}
