import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getPlatformDb } from "@/db";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  let isHealthy = true;
  try {
    await getPlatformDb().execute(sql`SELECT 1`);
  } catch (error: unknown) {
    isHealthy = false;
    logger.error("Health check could not reach the database", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "unavailable",
      service: "clinica-chang",
      timestamp: new Date().toISOString(),
    },
    { status: isHealthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
