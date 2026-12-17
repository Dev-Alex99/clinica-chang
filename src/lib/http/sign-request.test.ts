import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { readSignRequest, SIGN_REQUEST_VALIDATION_MESSAGE } from "./sign-request";

function post(body: string | null): Request {
  return new Request("http://localhost/api/v1/clinical-records/x/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === null ? {} : { body }),
  });
}

describe("readSignRequest (ticket fiabilidad/02)", () => {
  it("returns the version the professional reviewed", async () => {
    await expect(
      readSignRequest(post(JSON.stringify({ expectedUpdatedAt: "2026-12-16T12:00:00.000Z" }))),
    ).resolves.toEqual({ expectedUpdatedAt: "2026-12-16T12:00:00.000Z" });
  });

  it.each([
    ["no body", null],
    ["an empty object", "{}"],
    ["a body that is not JSON", "assinar"],
    ["a version that is not a timestamp", JSON.stringify({ expectedUpdatedAt: "ontem" })],
  ])(
    "refuses a signature with %s, so no client signs without pinning a version",
    async (_, body) => {
      await expect(readSignRequest(post(body))).rejects.toBeInstanceOf(ZodError);
    },
  );

  it("tells the professional to reload before signing again", () => {
    expect(SIGN_REQUEST_VALIDATION_MESSAGE).toBe(
      "Não foi possível confirmar a versão revisada. Recarregue a página e assine novamente.",
    );
  });
});
