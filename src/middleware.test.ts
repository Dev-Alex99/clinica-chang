import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "./middleware";

const CANONICAL = "app.curadesk.com.br";

function requestTo(url: string, init: { host?: string; method?: string } = {}): NextRequest {
  const parsed = new URL(url);
  return new NextRequest(parsed, {
    method: init.method ?? "GET",
    headers: { host: init.host ?? parsed.host },
  });
}

describe("middleware canonical host", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serves the canonical host without redirecting", () => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(requestTo("https://app.curadesk.com.br/recepcao"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each([
    "curadesk.com.br",
    "www.curadesk.com.br",
    "clinicachang.cloud",
    "APP.curadesk.com.br.evil.example",
  ])("redirects %s to the canonical host with a 308, keeping path and query", (host) => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(
      requestTo(`https://${host}/documento/abc123?via=qr&lang=pt`, { host }),
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "https://app.curadesk.com.br/documento/abc123?via=qr&lang=pt",
    );
  });

  it("redirects API calls on another host too, with a 308 that keeps the method", () => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(
      requestTo("https://clinicachang.cloud/api/auth/login", {
        host: "clinicachang.cloud",
        method: "POST",
      }),
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://app.curadesk.com.br/api/auth/login");
  });

  it("matches the canonical host case-insensitively and ignores a port", () => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(
      requestTo("https://app.curadesk.com.br/painel", { host: "App.CuraDesk.com.br:443" }),
    );

    expect(response.status).toBe(200);
  });

  it("never redirects the health check, whatever the host", () => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(
      requestTo("http://127.0.0.1:3000/api/health", { host: "127.0.0.1:3000" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each([undefined, ""])("does not redirect when CANONICAL_HOST is %j", (value) => {
    if (value !== undefined) {
      vi.stubEnv("CANONICAL_HOST", value);
    }

    const response = middleware(
      requestTo("http://localhost:3000/recepcao?x=1", { host: "localhost:3000" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("still applies the mutation guard on the canonical host", () => {
    vi.stubEnv("CANONICAL_HOST", CANONICAL);

    const response = middleware(
      new NextRequest("https://app.curadesk.com.br/api/v1/patients", {
        method: "POST",
        headers: { host: CANONICAL, origin: "https://evil.example" },
      }),
    );

    expect(response.status).toBe(403);
  });
});
