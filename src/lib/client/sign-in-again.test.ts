import { afterEach, describe, expect, it, vi } from "vitest";
import { signInAgain } from "./sign-in-again";

const USER_ID = "0193a1b2-0000-7000-8000-000000000001";

function stubLogin(status: number, body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => Response.json(body, { status })),
  );
}

describe("signInAgain", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the second factor when the login answers with its MFA step", async () => {
    stubLogin(200, { step: "MFA" });

    const result = await signInAgain("pessoa@clinica.com.br", "segredo-forte", USER_ID);

    expect(result).toMatchObject({ ok: false, secondFactorRequired: true });
  });

  it("signs in again as the same user", async () => {
    stubLogin(200, { actor: { userId: USER_ID } });

    expect(await signInAgain("pessoa@clinica.com.br", "segredo-forte", USER_ID)).toEqual({
      ok: true,
    });
  });

  it("reports wrong credentials with the server's message", async () => {
    stubLogin(401, { error: "Credenciais inválidas." });

    expect(await signInAgain("pessoa@clinica.com.br", "errada", USER_ID)).toEqual({
      ok: false,
      message: "Credenciais inválidas.",
    });
  });
});
