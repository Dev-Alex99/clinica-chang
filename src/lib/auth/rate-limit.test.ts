import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, resetRateLimitStore } from "./rate-limit";

describe("Sliding-window in-memory rate limiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T12:00:00.000Z"));
    resetRateLimitStore();
  });

  afterEach(() => {
    resetRateLimitStore();
    vi.useRealTimers();
  });

  it("allows requests up to maxRequests and decrements remaining", () => {
    const options = { maxRequests: 3, windowMs: 60_000 };

    expect(checkRateLimit("login:192.0.2.10", options)).toEqual({
      allowed: true,
      remaining: 2,
      retryAfterSeconds: 0,
    });
    expect(checkRateLimit("login:192.0.2.10", options)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(checkRateLimit("login:192.0.2.10", options)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
  });

  it("denies requests over the limit with a positive retryAfterSeconds", () => {
    const options = { maxRequests: 2, windowMs: 5 * 60_000 };

    expect(checkRateLimit("login:198.51.100.5", options).allowed).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(checkRateLimit("login:198.51.100.5", options).allowed).toBe(true);

    vi.advanceTimersByTime(5_000);
    const blocked = checkRateLimit("login:198.51.100.5", options);

    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    // Oldest attempt was 15s ago in a 300s window -> 285s remaining.
    expect(blocked.retryAfterSeconds).toBe(285);
  });

  it("tracks keys independently without cross-interference", () => {
    const options = { maxRequests: 1, windowMs: 60_000 };

    expect(checkRateLimit("login:203.0.113.1", options).allowed).toBe(true);
    expect(checkRateLimit("login:203.0.113.1", options).allowed).toBe(false);

    const otherClient = checkRateLimit("login:203.0.113.2", options);
    expect(otherClient).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
  });

  it("recovers as older requests slide out of the window", () => {
    const options = { maxRequests: 2, windowMs: 60_000 };

    expect(checkRateLimit("login:192.0.2.42", options).allowed).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(checkRateLimit("login:192.0.2.42", options).allowed).toBe(true);

    // Still within 60s of the first request -> denied
    vi.advanceTimersByTime(39_000);
    const stillBlocked = checkRateLimit("login:192.0.2.42", options);
    expect(stillBlocked.allowed).toBe(false);
    expect(stillBlocked.retryAfterSeconds).toBe(1);

    // Advance 1s more -> first request is now exactly 60s old and expires
    vi.advanceTimersByTime(1_000);
    const recovered = checkRateLimit("login:192.0.2.42", options);
    expect(recovered).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    // Advance past the entire window -> full quota restored
    vi.advanceTimersByTime(60_000);
    const fullQuota = checkRateLimit("login:192.0.2.42", options);
    expect(fullQuota).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
  });

  it("prunes expired buckets periodically without breaking active ones", () => {
    const options = { maxRequests: 1, windowMs: 10_000 };

    expect(checkRateLimit("login:stale-client", options).allowed).toBe(true);
    expect(checkRateLimit("login:stale-client", options).allowed).toBe(false);

    // Advance past both the bucket window (10s) and the periodic prune interval (60s)
    vi.advanceTimersByTime(65_000);

    expect(checkRateLimit("login:fresh-client", options).allowed).toBe(true);
    expect(checkRateLimit("login:stale-client", options)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });
  });

  it("rejects invalid rate limit options", () => {
    expect(() =>
      checkRateLimit("login:bad", { maxRequests: 0, windowMs: 60_000 }),
    ).toThrow(RangeError);
    expect(() =>
      checkRateLimit("login:bad", { maxRequests: 5, windowMs: 0 }),
    ).toThrow(RangeError);
  });
});
