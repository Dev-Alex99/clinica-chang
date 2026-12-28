import { afterEach, describe, expect, inject, it, vi } from "vitest";
import { closeDbPool, getPlatformDb, readPlatformRuntimeRole } from "@/db";
import { getRuntimeRoleGateStatus, resetRuntimeRoleGate } from "@/db/runtime-role-gate";
import { logger } from "@/lib/logger";
import { OWNER_ROLE } from "@/test/database-owner";
import { withSessionRole } from "@/test/database-roles";

/** Boots the server's instrumentation hook the way Next.js does, against `databaseUrl`. */
async function startApp(databaseUrl: string): Promise<void> {
  vi.resetModules();
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("DATABASE_URL", databaseUrl);
  const { register } = await import("@/instrumentation");
  await register();
}

describe("Server start-up refuses a database role that can bypass Row-Level Security", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    resetRuntimeRoleGate();
    await closeDbPool();
    vi.unstubAllEnvs();
  });

  it("does not start with the schema owner's connection (superuser or BYPASSRLS)", async () => {
    await expect(startApp(inject("testDatabaseUrl"))).rejects.toThrow(/bypass Row-Level Security/);
    expect(getRuntimeRoleGateStatus()).toBe("rejected");
  });

  it("does not start with a role that is not a superuser but has BYPASSRLS", async () => {
    await expect(startApp(withSessionRole(inject("testDatabaseUrl"), OWNER_ROLE))).rejects.toThrow(
      new RegExp(`"${OWNER_ROLE}".*bypass Row-Level Security`),
    );
    expect(getRuntimeRoleGateStatus()).toBe("rejected");
  });

  it("starts with the application role clinica_chang_app", async () => {
    await expect(
      startApp(withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app")),
    ).resolves.toBeUndefined();
    expect(getRuntimeRoleGateStatus()).toBe("verified");
  });

  it("defers role verification when PostgreSQL is unreachable at start-up and enforces it fail-closed on recovery", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    vi.spyOn(logger, "info").mockImplementation(() => undefined);

    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";

    // Resolving keeps Next.js from caching a permanently rejected prepare() promise.
    await expect(startApp(unreachable.toString())).resolves.toBeUndefined();
    expect(getRuntimeRoleGateStatus()).toBe("pending");

    // Once PostgreSQL is reachable as clinica_chang_app, the first query verifies and recovers.
    await closeDbPool();
    vi.stubEnv("DATABASE_URL", withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"));
    const role = await readPlatformRuntimeRole(getPlatformDb());
    expect(role).toEqual({ name: "clinica_chang_app", rlsEnforced: true });
    expect(getRuntimeRoleGateStatus()).toBe("verified");
  });

  it("does not start on a non-outage database configuration error (e.g. nonexistent database)", async () => {
    const missingDb = new URL(inject("testDatabaseUrl"));
    missingDb.pathname = "/clinica_chang_does_not_exist_08";

    await expect(startApp(missingDb.toString())).rejects.toThrow();
  });
});
