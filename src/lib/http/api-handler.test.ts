import { NextResponse } from "next/server";
import { DatabaseError } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AuthorizationError } from "@/lib/auth/rbac";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-errors";
import { logger } from "@/lib/logger";
import { apiHandler, CONCURRENT_UPDATE_MESSAGE, INTERNAL_ERROR_MESSAGE } from "./api-handler";

const ROUTE = "POST /api/v1/example";

function pgError(code: string): DatabaseError {
  const error = new DatabaseError("duplicate key value violates unique constraint \"uq_patient_cpf\"", 0, "error");
  error.code = code;
  error.severity = "ERROR";
  error.detail = "Key (cpf)=(52998224725) already exists.";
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
  return { status: response.status, body: await response.json(), cacheControl: response.headers.get("cache-control") };
}

describe("apiHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes the handler's response through and forwards its arguments", async () => {
    const handler = apiHandler(ROUTE, async (id: string, n: number) => NextResponse.json({ data: `${id}:${n}` }, { status: 201 }));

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
    expect(await respond(new AuthorizationError({ actorId: "u-1", resource: "patients", action: "update" }))).toMatchObject({
      status: 403,
      body: { error: { code: "FORBIDDEN", message: "Acesso negado para esta operação." } },
    });
  });

  it("answers a ZodError with 422 and the field messages", async () => {
    const parsed = z.object({ name: z.string({ required_error: "Informe o nome." }) }).safeParse({});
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
    expect((await respond(error, { validationMessage: "Dados da sala inválidos." })).body.error.message).toBe(
      "Dados da sala inválidos.",
    );
  });

  it("answers 409 to a unique violation, a serialization failure, a deadlock and a lock timeout, never 500", async () => {
    for (const code of ["23505", "40001", "40P01", "55P03"]) {
      expect(await respond(drizzleWrapped(pgError(code)))).toEqual({
        status: 409,
        body: { error: { code: "CONCURRENT_UPDATE", message: CONCURRENT_UPDATE_MESSAGE } },
        cacheControl: "no-store",
      });
    }
    expect((await respond(pgError("23505"))).status).toBe(409);
  });

  it("logs anything else without its message or details and answers 500", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const result = await respond(drizzleWrapped(pgError("23503")));

    expect(result).toEqual({
      status: 500,
      body: { error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE } },
      cacheControl: "no-store",
    });
    expect(logged).toHaveBeenCalledWith("Unhandled error in API route", { route: ROUTE, errorName: "Error", pgCode: "23503" });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("52998224725");
  });

  it("does not read a domain error's code as a SQLSTATE", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const lookalike = Object.assign(new Error("not a pg error"), { code: "23505" });

    expect((await respond(lookalike)).status).toBe(500);
  });

  it("tries the route's own mapping first and falls through when it returns undefined", async () => {
    const mapError = (error: unknown) =>
      error instanceof EncounterNotFoundError ? NextResponse.json({ custom: true }, { status: 410 }) : undefined;

    expect(await respond(new EncounterNotFoundError("e-1"), { mapError })).toMatchObject({ status: 410, body: { custom: true } });
    expect((await respond(drizzleWrapped(pgError("23505")), { mapError })).status).toBe(409);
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
});
