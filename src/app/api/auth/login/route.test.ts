import { NextRequest } from "next/server";
import { DatabaseError } from "pg";
import { afterEach, describe, expect, inject, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { closeDbPool } from "@/db";
import {
  SERVICE_UNAVAILABLE_MESSAGE,
  SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS,
} from "@/lib/http/database-outage";
import { logger } from "@/lib/logger";
import * as rateLimitStoreModule from "@/lib/rate-limit/rate-limit-store";

function loginRequest(email = "medico@clinicachang.local"): NextRequest {
  return new NextRequest("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
    body: JSON.stringify({ email, password: "SecretPassword!2026" }),
  });
}

function pgOutageError(code: string): DatabaseError {
  const error = new DatabaseError("the database system is starting up", 0, "error");
  error.code = code;
  error.severity = "FATAL";
  return error;
}

describe("POST /api/auth/login during a database outage (reliability ticket 08)", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeDbPool();
    vi.unstubAllEnvs();
  });

  it("answers 503 with the apiHandler pt-BR message and Retry-After when PostgreSQL is unreachable", async () => {
    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";
    vi.stubEnv("DATABASE_URL", unreachable.toString());

    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const response = await login(loginRequest());

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe(SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: SERVICE_UNAVAILABLE_MESSAGE,
      code: "SERVICE_UNAVAILABLE",
    });
    expect(warn).toHaveBeenCalledWith(
      "Database unavailable during login",
      expect.objectContaining({ errorName: expect.any(String) }),
    );
    expect(errorLog).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SecretPassword!2026");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("medico@clinicachang.local");
  });

  it("answers 503 for wrapped PostgreSQL startup/shutdown and pool timeout errors", async () => {
    const outages: readonly unknown[] = [
      new Error("Failed query", { cause: pgOutageError("57P03") }),
      new Error("Failed query", { cause: new Error("timeout exceeded when trying to connect") }),
      Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
    ];

    vi.stubEnv("DATABASE_URL", inject("testDatabaseUrl"));
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    for (const outage of outages) {
      vi.spyOn(rateLimitStoreModule, "getRateLimitStore").mockReturnValue({
        consume: vi.fn().mockRejectedValue(outage),
      });

      const response = await login(loginRequest());
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe(SERVICE_UNAVAILABLE_RETRY_AFTER_SECONDS);
      expect(await response.json()).toEqual({
        error: SERVICE_UNAVAILABLE_MESSAGE,
        code: "SERVICE_UNAVAILABLE",
      });
    }
  });

  it("still answers 500 for unexpected non-outage errors", async () => {
    vi.stubEnv("DATABASE_URL", inject("testDatabaseUrl"));
    const errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    vi.spyOn(rateLimitStoreModule, "getRateLimitStore").mockReturnValue({
      consume: vi.fn().mockRejectedValue(new TypeError("unexpected internal bug")),
    });

    const response = await login(loginRequest());

    expect(response.status).toBe(500);
    expect(response.headers.get("retry-after")).toBeNull();
    expect(await response.json()).toEqual({ error: "Erro interno ao autenticar." });
    expect(errorLog).toHaveBeenCalledWith("Unexpected error during login", {
      errorName: "TypeError",
    });
  });
});
