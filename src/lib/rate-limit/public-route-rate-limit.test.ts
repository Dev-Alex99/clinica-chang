import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { GET as viewConsent } from "@/app/api/public/termo/[token]/route";
import { POST as signConsent } from "@/app/api/public/termo/[token]/sign/route";
import { closeDbPool } from "@/db";
import { generateUuidV7 } from "@/db/uuid";

const TEN_MINUTES_MS = 10 * 60_000;

function uniqueIpv4(): string {
  const bytes = generateUuidV7().replace(/-/g, "").slice(-6);
  const octets = [0, 2, 4].map((offset) => Number.parseInt(bytes.slice(offset, offset + 2), 16));
  return `10.${octets.join(".")}`;
}

function uniqueToken(): string {
  return `unknown-${generateUuidV7()}`;
}

function tokenContext(token: string): { readonly params: Promise<{ readonly token: string }> } {
  return { params: Promise.resolve({ token }) };
}

function viewRequest(ipAddress: string, token: string): NextRequest {
  return new NextRequest(`http://localhost/api/public/termo/${token}`, {
    method: "GET",
    headers: { "x-forwarded-for": ipAddress },
  });
}

function signRequest(ipAddress: string, token: string): NextRequest {
  return new NextRequest(`http://localhost/api/public/termo/${token}/sign`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // Earlier hops are client-supplied; the extractor trusts only the last one.
      "x-forwarded-for": `192.0.2.1, ${ipAddress}`,
    },
    body: JSON.stringify({ signatureDataUrl: "data:image/png;base64,AAAA" }),
  });
}

describe("Public route rate limit (TCLE signing)", () => {
  const logged: string[] = [];

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", inject("testDatabaseUrl"));
  });

  afterAll(async () => {
    await closeDbPool();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    // One second into the next fixed window, so all six requests share it.
    const nextWindowStart = (Math.floor(Date.now() / TEN_MINUTES_MS) + 1) * TEN_MINUTES_MS;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(nextWindowStart + 1_000));

    logged.length = 0;
    const capture = (chunk: string | Uint8Array): boolean => {
      logged.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    };
    vi.spyOn(process.stdout, "write").mockImplementation(capture);
    vi.spyOn(process.stderr, "write").mockImplementation(capture);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("lets twenty patients sign their TCLE from the clinic's single IP within 10 minutes", async () => {
    const clinicIp = uniqueIpv4();

    for (let patient = 1; patient <= 20; patient += 1) {
      const token = uniqueToken();
      const view = await viewConsent(viewRequest(clinicIp, token), tokenContext(token));
      expect(view.status).not.toBe(429);
      const signed = await signConsent(signRequest(clinicIp, token), tokenContext(token));
      expect(signed.status).not.toBe(429);
    }
  });

  it("answers the sixth signature attempt on one token within 10 minutes with 429, whatever the IP", async () => {
    const token = uniqueToken();

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await signConsent(signRequest(uniqueIpv4(), token), tokenContext(token));
      expect(response.status).not.toBe(429);
    }

    const limited = await signConsent(signRequest(uniqueIpv4(), token), tokenContext(token));

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("599");
    expect(await limited.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
      },
    });

    const otherToken = uniqueToken();
    const otherPatient = await signConsent(
      signRequest(uniqueIpv4(), otherToken),
      tokenContext(otherToken),
    );
    expect(otherPatient.status).not.toBe(429);
  });

  it("still blocks one IP that walks through many tokens once it passes the IP ceiling", async () => {
    const ipAddress = uniqueIpv4();

    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const token = uniqueToken();
      const response = await signConsent(signRequest(ipAddress, token), tokenContext(token));
      expect(response.status).not.toBe(429);
    }

    const token = uniqueToken();
    const limited = await signConsent(signRequest(ipAddress, token), tokenContext(token));

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("599");
  });

  it("logs the route and counter of a 429, never the client IP or the token", async () => {
    const ipAddress = uniqueIpv4();
    const token = uniqueToken();

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await signConsent(signRequest(ipAddress, token), tokenContext(token));
    }

    const output = logged.join("");
    expect(output).toContain("POST /api/public/termo/[token]/sign");
    expect(output).toContain('"count":6');
    expect(output).not.toContain(ipAddress);
    expect(output).not.toContain(token);
  });
});
