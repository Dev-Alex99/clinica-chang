import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { DatabaseError } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-errors";
import { logger } from "@/lib/logger";
import { PsychologyCryptoError } from "@/lib/psychology/crypto";
import {
  apiHandler,
  CONCURRENT_UPDATE_MESSAGE,
  INSUFFICIENT_STORAGE_MESSAGE,
  INTERNAL_ERROR_MESSAGE,
  PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE,
  SERVICE_UNAVAILABLE_MESSAGE,
} from "./api-handler";
import { DUPLICATE_RECORD_CONFLICT } from "./unique-constraint-conflicts";

const ROUTE = "POST /api/v1/example";

function pgError(code: string, constraint?: string): DatabaseError {
  const error = new DatabaseError(
    `duplicate key value violates unique constraint "${constraint ?? "?"}"`,
    0,
    "error",
  );
  error.code = code;
  error.severity = "ERROR";
  error.detail = "Key (cpf)=(52998224725) already exists.";
  error.constraint = constraint;
  return error;
}

/** How Drizzle surfaces a failed query: its own error with the driver's as `cause`. */
function drizzleWrapped(cause: unknown): Error {
  return new Error("Failed query: insert into patients ...", { cause });
}

async function respond(thrown: unknown, options?: Parameters<typeof apiHandler>[2]) {
  const handler = apiHandler(
    ROUTE,
    async (): Promise<Response> => {
      throw thrown;
    },
    options,
  );
  const response = await handler();
  return {
    status: response.status,
    body: await response.json(),
    cacheControl: response.headers.get("cache-control"),
  };
}

describe("apiHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes the handler's response through and forwards its arguments", async () => {
    const handler = apiHandler(ROUTE, async (id: string, n: number) =>
      NextResponse.json({ data: `${id}:${n}` }, { status: 201 }),
    );

    const response = await handler("abc", 2);

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ data: "abc:2" });
  });

  it("answers a domain error with its own status, code and pt-BR message", async () => {
    expect(await respond(new EncounterNotFoundError("e-1"))).toEqual({
      status: 404,
      body: { error: { code: "ENCOUNTER_NOT_FOUND", message: "Atendimento não encontrado." } },
      cacheControl: "no-store",
    });
    expect(
      await respond(
        new AuthorizationError({ actorId: "u-1", resource: "patients", action: "update" }),
      ),
    ).toMatchObject({
      status: 403,
      body: { error: { code: "FORBIDDEN", message: "Acesso negado para esta operação." } },
    });
  });

  it("answers a ZodError with 422 and the field messages", async () => {
    const parsed = z
      .object({ name: z.string({ required_error: "Informe o nome." }) })
      .safeParse({});
    const error = parsed.success ? undefined : parsed.error;

    expect(await respond(error)).toEqual({
      status: 422,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Informe o nome.",
          details: [{ path: "name", message: "Informe o nome." }],
        },
      },
      cacheControl: "no-store",
    });
    expect(
      (await respond(error, { validationMessage: "Dados da sala inválidos." })).body.error.message,
    ).toBe("Dados da sala inválidos.");
  });

  it("answers 409 'reload and try again' to a serialization failure, a deadlock and a lock timeout, never 500", async () => {
    for (const code of ["40001", "40P01", "55P03"]) {
      expect(await respond(drizzleWrapped(pgError(code)))).toEqual({
        status: 409,
        body: { error: { code: "CONCURRENT_UPDATE", message: CONCURRENT_UPDATE_MESSAGE } },
        cacheControl: "no-store",
      });
    }
    expect((await respond(pgError("40001"))).status).toBe(409);
  });

  it("answers a violation of a known unique constraint with that constraint's own 409, without logging", async () => {
    const warned = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    expect(await respond(drizzleWrapped(pgError("23505", "uq_patients_clinic_cpf")))).toEqual({
      status: 409,
      body: {
        error: {
          code: "DUPLICATE_PATIENT",
          message: "Já existe um paciente cadastrado com este CPF.",
        },
      },
      cacheControl: "no-store",
    });
    expect((await respond(pgError("23505", "uq_rooms_clinic_code"))).body.error.code).toBe(
      "ROOM_ALREADY_EXISTS",
    );
    expect(warned).not.toHaveBeenCalled();
  });

  it("answers a violation of an unknown unique constraint with a generic duplicate 409 and logs the constraint name", async () => {
    const warned = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    for (const constraint of ["uq_something_new", undefined, "constructor"]) {
      expect(await respond(drizzleWrapped(pgError("23505", constraint)))).toEqual({
        status: 409,
        body: {
          error: {
            code: DUPLICATE_RECORD_CONFLICT.code,
            message: DUPLICATE_RECORD_CONFLICT.message,
          },
        },
        cacheControl: "no-store",
      });
    }
    expect(warned).toHaveBeenCalledWith("Unmapped unique violation in API route", {
      route: ROUTE,
      pgCode: "23505",
      constraint: "uq_something_new",
    });
    expect(warned).toHaveBeenCalledWith("Unmapped unique violation in API route", {
      route: ROUTE,
      pgCode: "23505",
      constraint: null,
    });
    expect(JSON.stringify(warned.mock.calls)).not.toContain("52998224725");
  });

  it("falls back to the defaults, and logs, when the route's own mapping throws", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const mapError = (): Response => {
      throw new TypeError("broken mapping");
    };

    expect((await respond(new EncounterNotFoundError("e-1"), { mapError })).status).toBe(404);
    expect(await respond(drizzleWrapped(pgError("23503")), { mapError })).toMatchObject({
      status: 500,
      body: { error: { code: "INTERNAL_ERROR" } },
    });
    expect(logged).toHaveBeenCalledWith("Route error mapping failed in API route", {
      route: ROUTE,
      errorName: "TypeError",
    });
  });

  it("rethrows Next's control-flow errors (redirect, notFound) instead of answering them", async () => {
    const redirecting = apiHandler(ROUTE, async (): Promise<Response> => redirect("/login"));
    const missing = apiHandler(ROUTE, async (): Promise<Response> => notFound());

    await expect(redirecting()).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
    await expect(missing()).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK;404"),
    });
  });

  it("logs anything else without its message or details and answers 500", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const result = await respond(drizzleWrapped(pgError("23503")));

    expect(result).toEqual({
      status: 500,
      body: { error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE } },
      cacheControl: "no-store",
    });
    expect(logged).toHaveBeenCalledWith("Unhandled error in API route", {
      route: ROUTE,
      errorName: "Error",
      pgCode: "23503",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("52998224725");
  });

  it("does not read a domain error's code as a SQLSTATE", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const lookalike = Object.assign(new Error("not a pg error"), { code: "23505" });

    expect((await respond(lookalike)).status).toBe(500);
  });

  it("tries the route's own mapping first and falls through when it returns undefined", async () => {
    const mapError = (error: unknown) =>
      error instanceof EncounterNotFoundError
        ? NextResponse.json({ custom: true }, { status: 410 })
        : undefined;

    expect(await respond(new EncounterNotFoundError("e-1"), { mapError })).toMatchObject({
      status: 410,
      body: { custom: true },
    });
    expect((await respond(drizzleWrapped(pgError("40001")), { mapError })).status).toBe(409);
  });

  it("renders the defaults as RFC 7807 problems for the routes that use them", async () => {
    expect((await respond(drizzleWrapped(pgError("40P01")), { format: "problem" })).body).toEqual({
      type: "about:blank",
      title: "Conflict",
      status: 409,
      code: "CONCURRENT_UPDATE",
      detail: CONCURRENT_UPDATE_MESSAGE,
    });
  });

  it("answers 503 'temporarily unavailable' while the database cannot be reached, never 500", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), {
      code: "ECONNREFUSED",
    });
    const outages: readonly unknown[] = [
      drizzleWrapped(new Error("timeout exceeded when trying to connect")),
      new Error("Connection terminated due to connection timeout"),
      drizzleWrapped(new Error("Connection terminated unexpectedly")),
      refused,
      new AggregateError([refused], "connect failed"),
      drizzleWrapped(pgError("57P01")),
      pgError("57P03"),
      pgError("53300"),
      drizzleWrapped(pgError("08006")),
    ];

    for (const outage of outages) {
      const handler = apiHandler(ROUTE, async (): Promise<Response> => {
        throw outage;
      });
      const response = await handler();
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("5");
      expect(await response.json()).toEqual({
        error: { code: "SERVICE_UNAVAILABLE", message: SERVICE_UNAVAILABLE_MESSAGE },
      });
    }
    expect(warn).toHaveBeenCalledWith("Database unavailable in API route", {
      route: ROUTE,
      errorName: "Error",
      pgCode: null,
    });
  });

  it("answers 503 PSYCHOLOGY_KEY_UNAVAILABLE to PsychologyCryptoError and logs only keyId, never content", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const secretInMessage = "NOTA_SIGILOSA_NAO_LOGAR_12345";

    const handlerWithKeyId = apiHandler(ROUTE, async (): Promise<Response> => {
      throw new PsychologyCryptoError("DECRYPTION_FAILED", secretInMessage, "key-old-v1");
    });
    const response = await handlerWithKeyId();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBeNull();
    expect(await response.json()).toEqual({
      error: {
        code: "PSYCHOLOGY_KEY_UNAVAILABLE",
        message: PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE,
      },
    });
    expect(logged).toHaveBeenCalledWith("Psychology encryption error in API route", {
      route: ROUTE,
      errorName: "PsychologyCryptoError",
      cryptoCode: "DECRYPTION_FAILED",
      keyId: "key-old-v1",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain(secretInMessage);

    const withoutKeyId = await respond(
      new PsychologyCryptoError("MISSING_ENCRYPTION_KEY", "Missing key"),
    );
    expect(withoutKeyId.status).toBe(503);
    expect(withoutKeyId.body).toEqual({
      error: {
        code: "PSYCHOLOGY_KEY_UNAVAILABLE",
        message: PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE,
      },
    });
    expect(logged).toHaveBeenCalledWith("Psychology encryption error in API route", {
      route: ROUTE,
      errorName: "PsychologyCryptoError",
      cryptoCode: "MISSING_ENCRYPTION_KEY",
      keyId: null,
    });
  });

  it("answers 507 in pt-BR and logs an error without PII when disk storage is full (ENOSPC or 53100)", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const enospc = Object.assign(
      new Error(
        "ENOSPC: no space left on device, write '/app/storage/attachments/patient-cpf.png'",
      ),
      { code: "ENOSPC" },
    );
    const wrapped = new Error("Storage write failed", { cause: enospc });
    const pgDiskFull = pgError("53100");

    for (const error of [enospc, wrapped, drizzleWrapped(pgDiskFull)]) {
      expect(await respond(error)).toEqual({
        status: 507,
        body: {
          error: { code: "INSUFFICIENT_STORAGE", message: INSUFFICIENT_STORAGE_MESSAGE },
        },
        cacheControl: "no-store",
      });
    }

    expect(await respond(enospc, { format: "problem" })).toEqual({
      status: 507,
      body: {
        type: "about:blank",
        title: "Insufficient Storage",
        status: 507,
        code: "INSUFFICIENT_STORAGE",
        detail: INSUFFICIENT_STORAGE_MESSAGE,
      },
      cacheControl: "no-store",
    });

    expect(logged).toHaveBeenCalledWith("Insufficient storage space in API route", {
      route: ROUTE,
      errorName: "Error",
      pgCode: null,
    });
    expect(logged).toHaveBeenCalledWith("Insufficient storage space in API route", {
      route: ROUTE,
      errorName: "Error",
      pgCode: "53100",
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("patient-cpf.png");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("52998224725");
  });
});
