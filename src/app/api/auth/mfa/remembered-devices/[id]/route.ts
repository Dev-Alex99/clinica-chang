import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getMfaRouteCaller,
  mfaErrorResponse,
  mfaJsonResponse,
  mfaUnauthenticatedResponse,
} from "@/lib/auth/mfa/mfa-http";
import { defaultMfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { forgetRememberedDevices } from "@/lib/auth/remembered-devices/remembered-device-service";
import { extractRequestClientMetadata } from "@/lib/auth/session";

interface RouteContext {
  readonly params: Promise<{ readonly id: string }>;
}

const deviceIdSchema = z.string().uuid();

/** "Esquecer" one of the caller's remembered devices. */
export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const caller = await getMfaRouteCaller();
    if (caller === null) {
      return mfaUnauthenticatedResponse();
    }
    const deviceId = deviceIdSchema.safeParse((await context.params).id);
    if (!deviceId.success) {
      return mfaJsonResponse({ error: "Dispositivo não encontrado." }, 404);
    }
    const forgotten = await forgetRememberedDevices(
      defaultMfaDependencies().db,
      caller.actor.userId,
      deviceId.data,
      extractRequestClientMetadata(request.headers),
    );
    return forgotten === 0
      ? mfaJsonResponse({ error: "Dispositivo não encontrado." }, 404)
      : mfaJsonResponse({ forgotten }, 200);
  } catch (error: unknown) {
    return mfaErrorResponse(error, "DELETE /api/auth/mfa/remembered-devices/[id]");
  }
}
