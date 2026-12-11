import { eq } from "drizzle-orm";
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
import { GET as lookupCep } from "@/app/api/public/cep/[cep]/route";
import { closeDbPool, getPlatformDb } from "@/db";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { userRoles, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const ONE_MINUTE_MS = 60_000;
const CEP = "40020000";

function uniqueIpv4(): string {
  const bytes = generateUuidV7().replace(/-/g, "").slice(-6);
  const octets = [0, 2, 4].map((offset) => Number.parseInt(bytes.slice(offset, offset + 2), 16));
  return `10.${octets.join(".")}`;
}

function cepRequest(ipAddress: string, sessionToken?: string): NextRequest {
  const headers = new Headers({ "x-forwarded-for": ipAddress });
  if (sessionToken !== undefined) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${sessionToken}`);
  }
  return new NextRequest(`http://localhost/api/public/cep/${CEP}`, { method: "GET", headers });
}

const cepContext = { params: Promise.resolve({ cep: CEP }) };

describe("CEP lookup rate limit", () => {
  const secretaryUserId = generateUuidV7();
  let secretarySessionToken = "";
  let lastWindowStart = 0;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", inject("testDatabaseUrl"));
    const db = getPlatformDb();
    await db.insert(users).values({
      id: secretaryUserId,
      email: `secretaria.cep.${secretaryUserId}@clinicachang.local`,
      passwordHash:
        "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      fullName: "Secretária Teste CEP",
    });
    await db.insert(userRoles).values({
      id: generateUuidV7(),
      clinicId: LEGACY_CLINIC_ID,
      userId: secretaryUserId,
      role: "SECRETARY",
    });
    const session = await createSession(secretaryUserId, null, "vitest", db);
    secretarySessionToken = session.token;
  });

  afterAll(async () => {
    await getPlatformDb().delete(users).where(eq(users.id, secretaryUserId));
    await closeDbPool();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    // One second into a fresh one-minute window: every lookup of a test shares it, no two tests do.
    const nextWindowStart = Math.max(
      (Math.floor(Date.now() / ONE_MINUTE_MS) + 1) * ONE_MINUTE_MS,
      lastWindowStart + ONE_MINUTE_MS,
    );
    lastWindowStart = nextWindowStart;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(nextWindowStart + 1_000));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          cep: "40020-000",
          logradouro: "Avenida Sete de Setembro",
          bairro: "Centro",
          localidade: "Salvador",
          uf: "BA",
          ibge: "2927408",
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not spend the patients' per-IP quota on an authenticated secretary's lookups", async () => {
    const clinicIp = uniqueIpv4();

    for (let lookup = 1; lookup <= 30; lookup += 1) {
      const response = await lookupCep(cepRequest(clinicIp, secretarySessionToken), cepContext);
      expect(response.status).toBe(200);
    }

    for (let lookup = 1; lookup <= 60; lookup += 1) {
      const response = await lookupCep(cepRequest(clinicIp), cepContext);
      expect(response.status).toBe(200);
    }

    const patientLimited = await lookupCep(cepRequest(clinicIp), cepContext);
    expect(patientLimited.status).toBe(429);
  });

  it("limits an authenticated secretary per user, wherever she connects from", async () => {
    for (let lookup = 1; lookup <= 30; lookup += 1) {
      const response = await lookupCep(cepRequest(uniqueIpv4(), secretarySessionToken), cepContext);
      expect(response.status).toBe(200);
    }

    const limited = await lookupCep(cepRequest(uniqueIpv4(), secretarySessionToken), cepContext);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("59");
  });

  it("counts a lookup with an invalid session cookie against its IP", async () => {
    const clinicIp = uniqueIpv4();

    for (let lookup = 1; lookup <= 60; lookup += 1) {
      const response = await lookupCep(
        cepRequest(clinicIp, `forged-${generateUuidV7()}`),
        cepContext,
      );
      expect(response.status).toBe(200);
    }

    const limited = await lookupCep(cepRequest(clinicIp, `forged-${generateUuidV7()}`), cepContext);
    expect(limited.status).toBe(429);
  });
});
