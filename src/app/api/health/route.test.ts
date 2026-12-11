import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";
import { createBypassRlsRole, type DisposableRole, withSessionRole } from "@/test/database-roles";

const healthBodySchema = z.object({
  status: z.string(),
  database: z.object({ role: z.string().nullable(), rlsEnforced: z.boolean() }),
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

describe("GET /api/health reports the database role the app runs as", () => {
  let bypassRole: DisposableRole;

  beforeAll(async () => {
    bypassRole = await createBypassRlsRole(inject("testDatabaseUrl"));
  });

  afterAll(async () => {
    await bypassRole.drop();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers ok and names the application role when Row-Level Security binds it", async () => {
    const { status, body } = await checkHealth(withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"));

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toEqual({ role: "clinica_chang_app", rlsEnforced: true });
  });

  it("answers 503 and names the role when the connection bypasses Row-Level Security", async () => {
    const { status, body } = await checkHealth(withSessionRole(inject("testDatabaseUrl"), bypassRole.name));

    expect(status).toBe(503);
    expect(body.status).toBe("unavailable");
    expect(body.database).toEqual({ role: bypassRole.name, rlsEnforced: false });
  });

  it("answers 503 on the schema owner's connection", async () => {
    const { status, body } = await checkHealth(inject("testDatabaseUrl"));

    expect(status).toBe(503);
    expect(body.database.rlsEnforced).toBe(false);
  });

  it("answers 503 without a role when the database is unreachable", async () => {
    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";

    const { status, body } = await checkHealth(unreachable.toString());

    expect(status).toBe(503);
    expect(body.database).toEqual({ role: null, rlsEnforced: false });
  });
});
