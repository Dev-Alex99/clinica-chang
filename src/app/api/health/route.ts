import { NextResponse } from "next/server";
import { readPlatformRuntimeRole } from "@/db";
import type { RuntimeRole } from "@/db/runtime-role";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Healthy only when the database answers as a role bound by Row-Level Security: a superuser or
 * BYPASSRLS connection would see every clinic's rows, so it reports 503 (spec 02, ticket 16).
 * The answer is public, so it names no role; a role that bypasses RLS is named in the server log.
 */
export async function GET() {
  let role: RuntimeRole | null = null;
  try {
    role = await readPlatformRuntimeRole();
  } catch (error: unknown) {
    logger.error("Health check could not reach the database", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }

  const isHealthy = role !== null && role.rlsEnforced;
  if (role !== null && !role.rlsEnforced) {
    logger.error("Health check found a database role that bypasses Row-Level Security", {
      role: role.name,
    });
  }

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "unavailable",
      service: "clinica-chang",
      database: { rlsEnforced: role?.rlsEnforced ?? false },
      timestamp: new Date().toISOString(),
    },
    { status: isHealthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
