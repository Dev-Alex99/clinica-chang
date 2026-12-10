import { CONSENT_TERM_STATUSES } from "@/db/schema/enums";
import type { ConsentTermStatus } from "@/db/schema/enums";

/** Failed identity checks a term tolerates; the attempt that reaches this number blocks it. */
export const MAX_FAILED_SIGN_ATTEMPTS = 5;

/**
 * Status shown to staff for a TCLE. Extends the stored status with states derived at read
 * time: `EXPIRED` once the link is past its deadline and `BLOCKED` once the signer failed the
 * identity check `MAX_FAILED_SIGN_ATTEMPTS` times. This module has no server dependencies so
 * client components can import it.
 */
export const CONSENT_TERM_LIST_STATUSES = [...CONSENT_TERM_STATUSES, "BLOCKED"] as const;
export type ConsentTermListStatus = (typeof CONSENT_TERM_LIST_STATUSES)[number];

export function resolveConsentTermListStatus(
  term: {
    readonly status: ConsentTermStatus;
    readonly expiresAt: Date;
    readonly failedSignAttempts: number;
  },
  now: Date,
): ConsentTermListStatus {
  if (term.status === "SIGNED") {
    return "SIGNED";
  }
  if (term.failedSignAttempts >= MAX_FAILED_SIGN_ATTEMPTS) {
    return "BLOCKED";
  }
  if (term.status === "EXPIRED" || term.expiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return "PENDING";
}
