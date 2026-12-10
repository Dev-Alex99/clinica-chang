import type { NextResponse } from "next/server";
import {
  getMfaRouteCaller,
  mfaErrorResponse,
  mfaJsonResponse,
  mfaUnauthenticatedResponse,
} from "@/lib/auth/mfa/mfa-http";
import { startMfaEnrollment } from "@/lib/auth/mfa/mfa-service";

/** Starts (or restarts) an enrollment; the secret goes to the user once and is never logged. */
export async function POST(): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (caller === null) {
      return mfaUnauthenticatedResponse();
    }
    return mfaJsonResponse({ enrollment: await startMfaEnrollment(caller.actor) }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "POST /api/auth/mfa/setup");
  }
}
