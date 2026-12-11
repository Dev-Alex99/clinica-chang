import {
  getRateLimitStore,
  PLATFORM_RATE_LIMIT_SCOPE,
  rateLimitKey,
} from "@/lib/rate-limit/rate-limit-store";
import type { RateLimitDecision, RateLimitStore } from "@/lib/rate-limit/rate-limit-store";

/** Invitation codes an account may try in each window, right or wrong. */
export const INVITATION_MAX_ATTEMPTS = 5;
export const INVITATION_ATTEMPT_WINDOW_MS = 15 * 60_000;
const INVITATION_ATTEMPT_SCOPE = "invitation:accept";

/**
 * Counts one attempt to accept an invitation for `userId`. Keyed per account (not per IP) on the
 * platform budget: a code is tried before its clinic is known.
 */
export type InvitationAttemptLimiter = (userId: string) => Promise<RateLimitDecision>;

export function createInvitationAttemptLimiter(store: RateLimitStore): InvitationAttemptLimiter {
  return (userId) =>
    store.consume(rateLimitKey(PLATFORM_RATE_LIMIT_SCOPE, INVITATION_ATTEMPT_SCOPE, userId), {
      maxRequests: INVITATION_MAX_ATTEMPTS,
      windowMs: INVITATION_ATTEMPT_WINDOW_MS,
    });
}

/** The application's persistent store, shared by every app instance. */
export const defaultInvitationAttemptLimiter: InvitationAttemptLimiter = (userId) =>
  createInvitationAttemptLimiter(getRateLimitStore())(userId);
