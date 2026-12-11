import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth/rbac";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { cookies } from "next/headers";
import type { ClinicId } from "@/db/clinic-id";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { findTenantContext } from "@/lib/auth/tenant-context";
import { mapEncounterRouteError } from "@/lib/encounters/encounter-service";
import {
  formatSseEvent,
  getQueueSseHub,
  SSE_HEARTBEAT_COMMENT,
  SSE_HEARTBEAT_INTERVAL_MS,
} from "@/lib/encounters/sse-hub";
import type { QueueEventPayload } from "@/lib/encounters/sse-hub";
import {
  getCurrentTvDevice,
  getTvDeviceByToken,
  TV_DEVICE_COOKIE_NAME,
  touchTvDeviceLastSeen,
} from "@/lib/painel/tv-device-service";
import { apiHandler } from "@/lib/http/api-handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function shouldDeliverEventToActor(actor: AuthActor, event: QueueEventPayload): boolean {
  if (hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    return true;
  }

  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    return false;
  }

  return (
    event.professionalId === actor.professionalId ||
    event.previousProfessionalId === actor.professionalId
  );
}

export const GET = apiHandler(
  "GET /api/v1/encounters/stream",
  async (request: NextRequest): Promise<Response> => {
    const tenant = await findTenantContext(request);
    const actor = tenant?.actor ?? null;
    let isPairedTvDevice = false;
    let clinicId: ClinicId;

    if (tenant !== null) {
      assertAuthorized(tenant.actor, "encounters", "read");
      clinicId = tenant.clinicId;
    } else {
      const tvDevice = await getCurrentTvDevice();
      if (tvDevice === null || tvDevice.status !== "PAIRED") {
        return NextResponse.json(
          {
            type: "about:blank",
            title: "Unauthorized",
            status: 401,
            code: "UNAUTHORIZED",
            detail: "Sessão expirada ou não autenticada.",
          },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      }

      isPairedTvDevice = true;
      clinicId = tvDevice.scope.clinicId;
      void touchTvDeviceLastSeen(tvDevice).catch(() => {
        // Non-fatal heartbeat update
      });
    }

    const cookieStore = await cookies();
    const credential =
      cookieStore.get(actor !== null ? SESSION_COOKIE_NAME : TV_DEVICE_COOKIE_NAME)?.value ?? "";
    const isStillAuthorized = async (): Promise<boolean> => {
      if (actor !== null) {
        // A switch to another clinic (in any tab) ends this clinic's stream.
        const session = await resolveSessionContext(credential);
        return session.kind === "ACTIVE" && session.clinic.clinicId === clinicId;
      }
      const device = await getTvDeviceByToken(credential);
      return device?.status === "PAIRED" && device.scope.clinicId === clinicId;
    };

    const encoder = new TextEncoder();
    const hub = getQueueSseHub();

    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;

        const safeEnqueue = (chunk: string): void => {
          if (closed) {
            return;
          }
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            performCleanup();
          }
        };

        // Only this clinic's events reach the stream; the hub never crosses clinics.
        const unsubscribe = hub.subscribe(
          clinicId,
          (event) => {
            if (!isPairedTvDevice && actor !== null && !shouldDeliverEventToActor(actor, event)) {
              return;
            }
            const eventId = `${event.encounterId}:${event.version}`;
            safeEnqueue(formatSseEvent(event, eventId));
          },
          () => performCleanup(),
        );

        const heartbeatTimer = setInterval(() => {
          // Logout, lock, expiry, deactivation and TV revocation close open streams.
          isStillAuthorized()
            .then((authorized) => {
              if (authorized) {
                safeEnqueue(SSE_HEARTBEAT_COMMENT);
              } else {
                performCleanup();
              }
            })
            .catch(() => performCleanup());
        }, SSE_HEARTBEAT_INTERVAL_MS);

        const performCleanup = (): void => {
          if (closed) {
            return;
          }
          closed = true;
          clearInterval(heartbeatTimer);
          unsubscribe();
          request.signal.removeEventListener("abort", performCleanup);
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        };

        cleanup = performCleanup;
        request.signal.addEventListener("abort", performCleanup);

        // Flush stream headers immediately so EventSource transitions to OPEN
        safeEnqueue(": connected\n\n");
      },
      cancel() {
        cleanup?.();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  },
  { mapError: mapEncounterRouteError, format: "problem" },
);
