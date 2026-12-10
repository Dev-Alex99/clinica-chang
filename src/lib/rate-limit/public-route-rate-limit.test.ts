import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { POST as signConsent } from "@/app/api/public/termo/[token]/sign/route";
import { closeDbPool } from "@/db";
import { generateUuidV7 } from "@/db/uuid";

const TEN_MINUTES_MS = 10 * 60_000;

function uniqueIpv4(): string {
  const bytes = generateUuidV7().replace(/-/g, "").slice(-6);
  const octets = [0, 2, 4].map((offset) => Number.parseInt(bytes.slice(offset, offset + 2), 16));
  return `10.${octets.join(".")}`;
}

function signRequest(ipAddress: string): NextRequest {
  return new NextRequest("http://localhost/api/public/termo/unknown-token/sign", {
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

  it("answers the sixth signature from the same IP within 10 minutes with 429 and Retry-After", async () => {
    const ipAddress = uniqueIpv4();
    const context = { params: Promise.resolve({ token: "unknown-token" }) };

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await signConsent(signRequest(ipAddress), context);
      expect(response.status).not.toBe(429);
    }

    const limited = await signConsent(signRequest(ipAddress), context);

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("599");
    expect(await limited.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
      },
    });

    const otherIp = await signConsent(signRequest(uniqueIpv4()), context);
    expect(otherIp.status).not.toBe(429);
  });

  it("logs the route and counter of a 429, never the client IP", async () => {
    const ipAddress = uniqueIpv4();
    const context = { params: Promise.resolve({ token: "unknown-token" }) };

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await signConsent(signRequest(ipAddress), context);
    }

    const output = logged.join("");
    expect(output).toContain("POST /api/public/termo/[token]/sign");
    expect(output).toContain('"count":6');
    expect(output).not.toContain(ipAddress);
  });
});
