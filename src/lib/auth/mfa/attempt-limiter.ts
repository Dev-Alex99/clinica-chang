import { checkRateLimit } from "@/lib/auth/rate-limit";
import type { RateLimitResult } from "@/lib/auth/rate-limit";

/** Second-factor attempts allowed per user in each window (TOTP and recovery codes alike). */
export const MFA_MAX_ATTEMPTS = 5;
export const MFA_ATTEMPT_WINDOW_MS = 15 * 60_000;

/**
 * Counts one second-factor attempt for `userId`. Every code check (login, enrollment,
 * an admin's own code on reset) consumes one, so a stolen password cannot brute-force
 * the 6-digit space. Async so a persistent store can back it.
 */
export type MfaAttemptLimiter = (userId: string) => Promise<RateLimitResult>;

/** The single place that binds MFA attempts to the application's rate-limit store. */
export const defaultMfaAttemptLimiter: MfaAttemptLimiter = (userId) =>
  Promise.resolve(
    checkRateLimit(`mfa:${userId}`, {
      maxRequests: MFA_MAX_ATTEMPTS,
      windowMs: MFA_ATTEMPT_WINDOW_MS,
    }),
  );
