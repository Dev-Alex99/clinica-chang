import { afterEach, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";
import { OWNER_ROLE } from "@/test/database-owner";
import { withSessionRole } from "@/test/database-roles";

/** The public answer names no database role: anyone can call it, and the role is the server's detail. */
const healthBodySchema = z.object({
  status: z.string(),
  database: z.object({ rlsEnforced: z.boolean() }).strict(),
});
type HealthBody = z.infer<typeof healthBodySchema>;

async function checkHealth(databaseUrl: string): Promise<{ status: number; body: HealthBody }> {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", databaseUrl);
  const { GET } = await import("@/app/api/health/route");
  const { closeDbPool } = await import("@/db");
  try {
    const response = await GET();
    const body = healthBodySchema.parse(await response.json());
    return { status: response.status, body };
  } finally {
    await closeDbPool();
  }
}

describe("GET /api/health reports whether Row-Level Security binds the database role", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers ok when Row-Level Security binds the application role", async () => {
    const { status, body } = await checkHealth(
      withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"),
    );

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toEqual({ rlsEnforced: true });
  });

  it("answers 503 when the connection bypasses Row-Level Security", async () => {
    const { status, body } = await checkHealth(
      withSessionRole(inject("testDatabaseUrl"), OWNER_ROLE),
    );

    expect(status).toBe(503);
    expect(body.status).toBe("unavailable");
    expect(body.database).toEqual({ rlsEnforced: false });
  });

  it("answers 503 on the schema owner's connection", async () => {
    const { status, body } = await checkHealth(inject("testDatabaseUrl"));

    expect(status).toBe(503);
    expect(body.database.rlsEnforced).toBe(false);
  });

  it("answers 503 when the database is unreachable", async () => {
    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";

    const { status, body } = await checkHealth(unreachable.toString());

    expect(status).toBe(503);
    expect(body.database).toEqual({ rlsEnforced: false });
  });
});
