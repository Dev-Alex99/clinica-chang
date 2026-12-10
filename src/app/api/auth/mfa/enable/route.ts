import type { NextRequest, NextResponse } from "next/server";
import {
  getMfaRouteCaller,
  mfaErrorResponse,
  mfaJsonResponse,
  mfaUnauthenticatedResponse,
} from "@/lib/auth/mfa/mfa-http";
import { confirmMfaEnrollment, mfaCodeSchema } from "@/lib/auth/mfa/mfa-service";
import { extractRequestClientMetadata } from "@/lib/auth/session";

/** Activates the pending factor with a first valid code; returns the recovery codes once. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (caller === null) {
      return mfaUnauthenticatedResponse();
    }
    const parsed = mfaCodeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return mfaJsonResponse({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, 422);
    }
    const { recoveryCodes } = await confirmMfaEnrollment(caller.actor, parsed.data, {
      currentSessionToken: caller.token,
      clientMeta: extractRequestClientMetadata(request.headers),
    });
    return mfaJsonResponse({ recoveryCodes }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "POST /api/auth/mfa/enable");
  }
}
