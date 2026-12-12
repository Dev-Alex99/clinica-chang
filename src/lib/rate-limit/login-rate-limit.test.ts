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
import { POST as login } from "@/app/api/auth/login/route";
import { closeDbPool } from "@/db";
import { generateUuidV7 } from "@/db/uuid";

const FIVE_MINUTES_MS = 5 * 60_000;
const FIFTEEN_MINUTES_MS = 15 * 60_000;

function uniqueIpv4(): string {
  const bytes = generateUuidV7().replace(/-/g, "").slice(-6);
  const octets = [0, 2, 4].map((offset) => Number.parseInt(bytes.slice(offset, offset + 2), 16));
  return `10.${octets.join(".")}`;
}

function loginRequest(ipAddress: string, identifier: string): NextRequest {
  return new NextRequest("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ipAddress },
    body: JSON.stringify({ identifier, password: "wrong-password" }),
  });
}

/**
 * Unlocking the inactivity screen without a session cookie: it spends the IP budget like any
 * login request but answers 401 before deriving a password key. Sixty password attempts would
 * run sixty serial scrypt derivations (the decoy hash), which under the load of the full suite
 * outlast the test timeout.
 */
function unlockRequestWithoutSession(ipAddress: string): NextRequest {
  return new NextRequest("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ipAddress },
    body: JSON.stringify({ unlockCurrentSession: true, password: "wrong-password" }),
  });
}

describe("Login rate limit on the persistent store", () => {
  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", inject("testDatabaseUrl"));
  });

  afterAll(async () => {
    await closeDbPool();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    // Start of a window that is aligned to both the 5-minute IP and 15-minute account limits.
    const nextWindowStart = (Math.floor(Date.now() / FIFTEEN_MINUTES_MS) + 1) * FIFTEEN_MINUTES_MS;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(nextWindowStart + 1_000));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets the clinic's shared IP make 60 requests in 5 minutes and answers the 61st attempt with 429 and Retry-After", async () => {
    // Ten staff logging in with MFA at the start of a shift already send 20 requests.
    const ipAddress = uniqueIpv4();

    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const response = await login(unlockRequestWithoutSession(ipAddress));
      expect(response.status).toBe(401);
    }

    const limited = await login(loginRequest(ipAddress, `nobody.${generateUuidV7()}`));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe(String((FIVE_MINUTES_MS - 1_000) / 1000));
  });

  it("answers the 11th attempt on one account within 15 minutes with 429, whatever the IP", async () => {
    const identifier = `target.${generateUuidV7()}`;

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await login(loginRequest(uniqueIpv4(), identifier));
      expect(response.status).toBe(401);
    }

    const limited = await login(loginRequest(uniqueIpv4(), identifier));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe(String((FIFTEEN_MINUTES_MS - 1_000) / 1000));
  });
});
