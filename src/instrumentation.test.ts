import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createBypassRlsRole, type DisposableRole, withSessionRole } from "@/test/database-roles";

/** Boots the server's instrumentation hook the way Next.js does, against `databaseUrl`. */
async function startApp(databaseUrl: string): Promise<void> {
  vi.resetModules();
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("DATABASE_URL", databaseUrl);
  const { register } = await import("@/instrumentation");
  await register();
}

describe("Server start-up refuses a database role that can bypass Row-Level Security", () => {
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

  it("does not start with the schema owner's connection (superuser or BYPASSRLS)", async () => {
    await expect(startApp(inject("testDatabaseUrl"))).rejects.toThrow(/bypass Row-Level Security/);
  });

  it("does not start with a role that is not a superuser but has BYPASSRLS", async () => {
    await expect(startApp(withSessionRole(inject("testDatabaseUrl"), bypassRole.name))).rejects.toThrow(
      new RegExp(`"${bypassRole.name}".*bypass Row-Level Security`),
    );
  });

  it("starts with the application role clinica_chang_app", async () => {
    await expect(startApp(withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"))).resolves.toBeUndefined();
  });

  it("does not start when it cannot verify the role, because the database is unreachable", async () => {
    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";
    await expect(startApp(unreachable.toString())).rejects.toThrow();
  });
});
