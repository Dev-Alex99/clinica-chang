import type { Pool } from "pg";
import { afterEach, describe, expect, inject, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { OWNER_ROLE } from "@/test/database-owner";
import { withSessionRole } from "@/test/database-roles";
import { createAppPool } from "./app-pool";
import { UnrestrictedDatabaseRoleError, type RuntimeRole } from "./runtime-role";
import {
  getRuntimeRoleGateStatus,
  getRuntimeRolePoolGate,
  resetRuntimeRoleGate,
  verifyRuntimeRoleAtStartup,
} from "./runtime-role-gate";

function connectionRefused(): Error {
  return Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
    code: "ECONNREFUSED",
  });
}

const pools: Pool[] = [];

function trackPool(pool: Pool): Pool {
  pools.push(pool);
  return pool;
}

describe("Runtime role startup gate and recovery (reliability ticket 08)", () => {
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetRuntimeRoleGate();
    await Promise.all(pools.splice(0).map((pool) => pool.end()));
  });

  it("retries with backoff in the background and recovers to verified once PostgreSQL responds", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);

    const checkRole = vi
      .fn<(url: string) => Promise<RuntimeRole>>()
      .mockRejectedValueOnce(connectionRefused())
      .mockRejectedValueOnce(connectionRefused())
      .mockResolvedValueOnce({ name: "clinica_chang_app", rlsEnforced: true });

    const initial = await verifyRuntimeRoleAtStartup("postgres://unused", {
      checkRole,
      retryDelaysMs: [100, 200, 400],
    });

    expect(initial).toBeNull();
    expect(getRuntimeRoleGateStatus()).toBe("pending");
    expect(warn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(checkRole).toHaveBeenCalledTimes(2);
    expect(getRuntimeRoleGateStatus()).toBe("pending");

    await vi.advanceTimersByTimeAsync(200);
    expect(checkRole).toHaveBeenCalledTimes(3);
    expect(getRuntimeRoleGateStatus()).toBe("verified");
    expect(info).toHaveBeenCalledWith("Database runtime role verified after startup recovery", {
      role: "clinica_chang_app",
    });

    // Once verified, background retries stop.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(checkRole).toHaveBeenCalledTimes(3);
  });

  it("latches rejected and stops retrying if PostgreSQL recovers with an unrestricted role", async () => {
    vi.useFakeTimers();
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const checkRole = vi
      .fn<(url: string) => Promise<RuntimeRole>>()
      .mockRejectedValueOnce(connectionRefused())
      .mockRejectedValueOnce(new UnrestrictedDatabaseRoleError("postgres"));

    await verifyRuntimeRoleAtStartup("postgres://unused", {
      checkRole,
      retryDelaysMs: [100, 200],
    });
    expect(getRuntimeRoleGateStatus()).toBe("pending");

    await vi.advanceTimersByTimeAsync(100);
    expect(getRuntimeRoleGateStatus()).toBe("rejected");
    expect(errorLog).toHaveBeenCalledWith(
      "Database role bypasses Row-Level Security after startup recovery; refusing database access",
      { role: "postgres" },
    );

    const gate = getRuntimeRolePoolGate();
    expect(() => gate.assertNotRejected()).toThrow(UnrestrictedDatabaseRoleError);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(checkRole).toHaveBeenCalledTimes(2);
  });

  it("rejects immediately at startup for non-outage errors such as invalid credentials", async () => {
    const authError = Object.assign(new Error("password authentication failed"), {
      code: "28P01",
      severity: "FATAL",
    });

    await expect(
      verifyRuntimeRoleAtStartup("postgres://unused", {
        checkRole: vi.fn().mockRejectedValue(authError),
      }),
    ).rejects.toThrow("password authentication failed");
    expect(getRuntimeRoleGateStatus()).toBe("idle");
  });

  it("enforces deferred verification fail-closed on the real PostgreSQL app pool", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    vi.spyOn(logger, "info").mockImplementation(() => undefined);

    await verifyRuntimeRoleAtStartup("postgres://unused", {
      checkRole: vi.fn().mockRejectedValue(connectionRefused()),
      retryDelaysMs: [60_000],
    });
    expect(getRuntimeRoleGateStatus()).toBe("pending");

    const appPool = trackPool(
      createAppPool(
        {
          connectionString: withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"),
          max: 2,
        },
        { runtimeRoleGate: getRuntimeRolePoolGate() },
      ),
    );

    // Concurrent requests while pending share the single verification and recover without restart.
    const results = await Promise.all([
      appPool.query<{ ok: number }>("SELECT 1 AS ok"),
      appPool.query<{ ok: number }>("SELECT 2 AS ok"),
    ]);

    expect(results.map((r) => r.rows[0]?.ok)).toEqual([1, 2]);
    expect(getRuntimeRoleGateStatus()).toBe("verified");
  });

  it("refuses real PostgreSQL queries when a pending gate recovers against a BYPASSRLS role", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    vi.spyOn(logger, "error").mockImplementation(() => undefined);

    await verifyRuntimeRoleAtStartup("postgres://unused", {
      checkRole: vi.fn().mockRejectedValue(connectionRefused()),
      retryDelaysMs: [60_000],
    });
    expect(getRuntimeRoleGateStatus()).toBe("pending");

    const ownerPool = trackPool(
      createAppPool(
        {
          connectionString: withSessionRole(inject("testDatabaseUrl"), OWNER_ROLE),
          max: 2,
        },
        { runtimeRoleGate: getRuntimeRolePoolGate() },
      ),
    );

    await expect(ownerPool.query("SELECT 1")).rejects.toThrow(
      new RegExp(`"${OWNER_ROLE}".*bypass Row-Level Security`),
    );
    expect(getRuntimeRoleGateStatus()).toBe("rejected");

    // Subsequent queries are rejected before touching PostgreSQL.
    await expect(ownerPool.query("SELECT 1")).rejects.toThrow(UnrestrictedDatabaseRoleError);
  });
});
