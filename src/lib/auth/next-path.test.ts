import { describe, expect, it } from "vitest";
import { loginPathFor, safeNextPath, termsAcceptancePathFor } from "./next-path";

describe("safeNextPath", () => {
  it.each([
    ["/recepcao/agenda/semana", "/recepcao/agenda/semana"],
    ["/recepcao?profissional=abc&data=2026-12-12", "/recepcao?profissional=abc&data=2026-12-12"],
    [
      "/pacientes/0193a1b2-0000-7000-8000-000000000001/prontuario#exames",
      "/pacientes/0193a1b2-0000-7000-8000-000000000001/prontuario#exames",
    ],
    ["/", "/"],
  ])("keeps the internal path %s", (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected);
  });

  it.each([
    ["an absolute URL", "https://evil.example/recepcao"],
    ["a scheme-relative URL", "//evil.example/recepcao"],
    ["a backslash host", "/\\evil.example"],
    ["a leading backslash", "\\\\evil.example"],
    ["an encoded second slash", "/%2Fevil.example"],
    ["an encoded backslash", "/%5Cevil.example"],
    ["a double-encoded slash", "/%252F%252Fevil.example"],
    ["a javascript URL", "javascript:alert(1)"],
    ["a relative path", "recepcao"],
    ["a tab inside the host", "/\t/evil.example"],
    ["a newline", "/recepcao\nSet-Cookie: x=1"],
    ["malformed encoding", "/%E0%A4%A"],
    ["the login page itself", "/login?next=/recepcao"],
    ["the terms acceptance page itself", "/aceitar-termos?next=/recepcao"],
    ["an API route", "/api/auth/logout"],
    ["an empty value", ""],
    ["no value", null],
  ])("rejects %s", (_label, raw) => {
    expect(safeNextPath(raw)).toBeNull();
  });

  it("rejects a path too long to be one of the app's pages", () => {
    expect(safeNextPath(`/recepcao?q=${"a".repeat(2_048)}`)).toBeNull();
  });
});

describe("loginPathFor", () => {
  it("adds the requested page as next=", () => {
    expect(loginPathFor("/recepcao/agenda/semana?data=2026-12-14")).toBe(
      "/login?next=%2Frecepcao%2Fagenda%2Fsemana%3Fdata%3D2026-12-14",
    );
  });

  it("is the bare login without a page worth returning to", () => {
    expect(loginPathFor(null)).toBe("/login");
    expect(loginPathFor("/")).toBe("/login");
    expect(loginPathFor("//evil.example")).toBe("/login");
  });
});

describe("termsAcceptancePathFor", () => {
  it("adds the requested page as next=", () => {
    expect(termsAcceptancePathFor("/recepcao/agenda/semana?data=2026-12-14")).toBe(
      "/aceitar-termos?next=%2Frecepcao%2Fagenda%2Fsemana%3Fdata%3D2026-12-14",
    );
  });

  it("is the bare /aceitar-termos without a page worth returning to", () => {
    expect(termsAcceptancePathFor(null)).toBe("/aceitar-termos");
    expect(termsAcceptancePathFor("/")).toBe("/aceitar-termos");
    expect(termsAcceptancePathFor("//evil.example")).toBe("/aceitar-termos");
    expect(termsAcceptancePathFor("/aceitar-termos")).toBe("/aceitar-termos");
  });
});
