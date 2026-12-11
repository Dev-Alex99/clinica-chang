import type { NextRequest, NextResponse } from "next/server";
import {
  getMfaRouteCaller,
  mfaErrorResponse,
  mfaJsonResponse,
  mfaUnauthenticatedResponse,
} from "@/lib/auth/mfa/mfa-http";
import { defaultMfaDependencies } from "@/lib/auth/mfa/mfa-service";
import {
  forgetRememberedDevices,
  listRememberedDevices,
} from "@/lib/auth/remembered-devices/remembered-device-service";
import { extractRequestClientMetadata } from "@/lib/auth/session";

/** The caller's browsers that skip the second factor ("Dispositivos lembrados"). */
export async function GET(): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (caller === null) {
      return mfaUnauthenticatedResponse();
    }
    const { db, clock } = defaultMfaDependencies();
    const devices = await listRememberedDevices(db, caller.actor.userId, clock());
    return mfaJsonResponse({ devices }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "GET /api/auth/mfa/remembered-devices");
  }
}

/** "Esquecer todos os dispositivos". */
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (caller === null) {
      return mfaUnauthenticatedResponse();
    }
    const forgotten = await forgetRememberedDevices(
      defaultMfaDependencies().db,
      caller.actor.userId,
      null,
      extractRequestClientMetadata(request.headers),
    );
    return mfaJsonResponse({ forgotten }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "DELETE /api/auth/mfa/remembered-devices");
  }
}
