import {
  getRateLimitStore,
  PLATFORM_RATE_LIMIT_SCOPE,
  rateLimitKey,
} from "@/lib/rate-limit/rate-limit-store";
import type { RateLimitDecision, RateLimitStore } from "@/lib/rate-limit/rate-limit-store";

/** Second-factor attempts allowed per user in each window (TOTP and recovery codes alike). */
export const MFA_MAX_ATTEMPTS = 5;
export const MFA_ATTEMPT_WINDOW_MS = 15 * 60_000;
export const MFA_ATTEMPT_SCOPE = "mfa:second-factor";

/**
 * Counts one second-factor attempt for `userId`. Every code check (login, enrollment,
 * an admin's own code on reset) consumes one, so a stolen password cannot brute-force
 * the 6-digit space.
 */
export type MfaAttemptLimiter = (userId: string) => Promise<RateLimitDecision>;

/** Binds MFA attempts to a rate-limit store, keyed per user (not per IP). */
export function createMfaAttemptLimiter(store: RateLimitStore): MfaAttemptLimiter {
  return (userId) =>
    store.consume(rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, MFA_ATTEMPT_SCOPE, userId), {
      maxRequests: MFA_MAX_ATTEMPTS,
      windowMs: MFA_ATTEMPT_WINDOW_MS,
    });
}

/** The application's persistent store, shared by every app instance. */
export const defaultMfaAttemptLimiter: MfaAttemptLimiter = (userId) =>
  createMfaAttemptLimiter(getRateLimitStore())(userId);
