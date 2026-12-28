import type { NextResponse } from "next/server";
import { getMfaRouteCaller, mfaErrorResponse, mfaJsonResponse } from "@/lib/auth/mfa/mfa-http";
import { getMfaStatus } from "@/lib/auth/mfa/mfa-service";

export async function GET(): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (!caller.ok) {
      return caller.response;
    }
    return mfaJsonResponse({ status: await getMfaStatus(caller.actor) }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "GET /api/auth/mfa");
  }
}
