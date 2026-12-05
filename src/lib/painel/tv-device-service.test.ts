import { getPainelCalls } from "@/lib/painel/painel-service";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, tvDisplayDevices, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getPainelCallsForTvDevice } from "@/lib/painel/painel-service";
import {
  TV_DEVICE_IDLE_EXPIRY_MS,
  DEFAULT_TV_DEVICE_LABEL,
  getTvDeviceByToken,
  hashTvDeviceToken,
  listTvDevices,
  pairTvDeviceByCode,
  requestTvPairing,
  revokeTvDevice,
  touchTvDeviceLastSeen,
  TV_PAIRING_INVALID_MESSAGE_PT_BR,
  TvDeviceNotFoundError,
  TvPairingCodeError,
} from "./tv-device-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

describe("TV display device pairing service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const createdDeviceIds: string[] = [];
  const createdUserIds: string[] = [];

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-tv-device-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const psychologistUserId = generateUuidV7();
    const inactiveSecretaryUserId = generateUuidV7();

    createdUserIds.push(
      secretaryUserId,
      adminUserId,
      doctorUserId,
      psychologistUserId,
      inactiveSecretaryUserId,
    );

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `tv-sec-${runSuffix}@clinicachang.test`,
        passwordHash: "not-used-in-service-test",
        fullName: "Secretária Teste TV",
        isActive: true,
      },
      {
        id: adminUserId,
        email: `tv-admin-${runSuffix}@clinicachang.test`,
        passwordHash: "not-used-in-service-test",
        fullName: "Admin Teste TV",
        isActive: true,
      },
      {
        id: doctorUserId,
        email: `tv-doc-${runSuffix}@clinicachang.test`,
        passwordHash: "not-used-in-service-test",
        fullName: "Médico Teste TV",
        isActive: true,
      },
      {
        id: psychologistUserId,
        email: `tv-psy-${runSuffix}@clinicachang.test`,
        passwordHash: "not-used-in-service-test",
        fullName: "Psicóloga Teste TV",
        isActive: true,
      },
      {
        id: inactiveSecretaryUserId,
        email: `tv-inactive-${runSuffix}@clinicachang.test`,
        passwordHash: "not-used-in-service-test",
        fullName: "Secretária Inativa Teste TV",
        isActive: false,
      },
    ]);

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: generateUuidV7(),
      councilType: "CRM",
      councilNumber: "12345-BA",
      councilActive: true,
    };

    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: generateUuidV7(),
      councilType: "CRP",
      councilNumber: "03/12345",
      councilActive: true,
    };

    inactiveSecretaryActor = {
      userId: inactiveSecretaryUserId,
      roles: ["SECRETARY"],
      isActive: false,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    if (createdDeviceIds.length > 0) {
      await db
        .delete(tvDisplayDevices)
        .where(inArray(tvDisplayDevices.id, createdDeviceIds));
    }
    if (createdUserIds.length > 0) {
      // Note: audit_logs is append-only (immutability trigger), so users referenced by
      // audit_logs.actor_id cannot be deleted if FK is RESTRICT, but actor_id is nullable/FK.
      // Let's only delete users not referenced by audit_logs.
      for (const uid of createdUserIds) {
        const [auditRow] = await db
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(eq(auditLogs.actorId, uid))
          .limit(1);
        if (auditRow === undefined) {
          await db.delete(users).where(eq(users.id, uid));
        }
      }
    }
    await pool.end();
  });

  it("executes full TV pairing lifecycle: PENDING -> PAIRED -> authorized painel read -> REVOKED with audit logs", async () => {
    const t0 = new Date("2026-11-28T15:00:00.000Z");

    // 1. Request pairing
    const requested = await requestTvPairing(db, t0);
    createdDeviceIds.push(requested.id);

    expect(requested.pairingCodeFormatted).toMatch(
      /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$/,
    );
    expect(requested.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(requested.expiresAt.getTime()).toBe(t0.getTime() + 15 * 60 * 1000);

    // Verify stored token hash matches SHA-256 (never raw token)
    const [dbRow] = await db
      .select()
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.id, requested.id))
      .limit(1);
    expect(dbRow).toBeDefined();
    expect(dbRow?.deviceTokenHash).toBe(hashTvDeviceToken(requested.rawToken));
    expect(dbRow?.deviceTokenHash).not.toBe(requested.rawToken);
    expect(dbRow?.status).toBe("PENDING");
    expect(dbRow?.label).toBe(DEFAULT_TV_DEVICE_LABEL);

    // 2. Lookup by token while PENDING
    const pendingLookup = await getTvDeviceByToken(requested.rawToken, db, t0);
    expect(pendingLookup).not.toBeNull();
    expect(pendingLookup?.status).toBe("PENDING");
    expect(pendingLookup?.pairingCodeFormatted).toBe(requested.pairingCodeFormatted);

    // PENDING TV cannot access painel calls yet
    if (pendingLookup !== null) {
      await expect(
        getPainelCallsForTvDevice(pendingLookup, db, t0),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    // 3. Secretary pairs by code (with hyphen and mixed case/spaces)
    const tPair = new Date("2026-11-28T15:03:00.000Z");
    const messyCode = `  ${requested.pairingCodeFormatted.toLowerCase()}  `;
    const paired = await pairTvDeviceByCode(
      secretaryActor,
      { code: messyCode, label: "TV Recepção Térreo" },
      clientMeta,
      db,
      tPair,
    );

    expect(paired.id).toBe(requested.id);
    expect(paired.status).toBe("PAIRED");
    expect(paired.label).toBe("TV Recepção Térreo");
    expect(paired.pairedByUserId).toBe(secretaryActor.userId);
    expect(paired.pairedAt?.toISOString()).toBe(tPair.toISOString());
    expect("deviceTokenHash" in paired).toBe(false);

    // Verify TV_DEVICE_PAIRED audit log
    const [pairedAudit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "TV_DEVICE_PAIRED"),
          eq(auditLogs.resourceType, "tv_display_device"),
          eq(auditLogs.resourceId, requested.id),
        ),
      )
      .limit(1);
    expect(pairedAudit).toBeDefined();
    expect(pairedAudit?.actorId).toBe(secretaryActor.userId);
    expect(pairedAudit?.actorRole).toBe("SECRETARY");

    // 4. Token validates as PAIRED and can read painel calls + updates lastSeenAt
    const pairedLookup = await getTvDeviceByToken(requested.rawToken, db, tPair);
    expect(pairedLookup?.status).toBe("PAIRED");
    expect(pairedLookup?.label).toBe("TV Recepção Térreo");

    const tPoll = new Date("2026-11-28T15:05:00.000Z");
    if (pairedLookup !== null) {
      const painelPayload = await getPainelCallsForTvDevice(pairedLookup, db, tPoll);
      expect(painelPayload.dateBahia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }

    // Verify listed by secretary & lastSeenAt updated & no tokenHash leaked
    const activeDevices = await listTvDevices(secretaryActor, db);
    const listed = activeDevices.find((d) => d.id === requested.id);
    expect(listed).toBeDefined();
    expect(listed?.lastSeenAt?.toISOString()).toBe(tPoll.toISOString());
    expect(listed !== undefined && "deviceTokenHash" in listed).toBe(false);

    // Re-pairing an already-paired code must fail with 410
    await expect(
      pairTvDeviceByCode(
        secretaryActor,
        { code: requested.pairingCodeFormatted },
        clientMeta,
        db,
        tPoll,
      ),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof TvPairingCodeError &&
        error.statusCode === 410 &&
        error.userMessagePtBr === TV_PAIRING_INVALID_MESSAGE_PT_BR
      );
    });

    // 5. Secretary revokes the TV
    const tRevoke = new Date("2026-11-28T15:10:00.000Z");
    const revoked = await revokeTvDevice(
      secretaryActor,
      requested.id,
      clientMeta,
      db,
      tRevoke,
    );
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.revokedAt?.toISOString()).toBe(tRevoke.toISOString());

    // Verify TV_DEVICE_REVOKED audit log
    const [revokedAudit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "TV_DEVICE_REVOKED"),
          eq(auditLogs.resourceType, "tv_display_device"),
          eq(auditLogs.resourceId, requested.id),
        ),
      )
      .limit(1);
    expect(revokedAudit).toBeDefined();
    expect(revokedAudit?.actorId).toBe(secretaryActor.userId);
    expect(revokedAudit?.actorRole).toBe("SECRETARY");

    // Revoked token resolves as REVOKED and is denied painel calls
    const revokedLookup = await getTvDeviceByToken(requested.rawToken, db, tRevoke);
    expect(revokedLookup?.status).toBe("REVOKED");
    if (revokedLookup !== null) {
      await expect(
        getPainelCallsForTvDevice(revokedLookup, db, tRevoke),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    // Revoked TV is no longer in active paired list
    const afterRevokeList = await listTvDevices(adminActor, db);
    expect(afterRevokeList.some((d) => d.id === requested.id)).toBe(false);
  });

  it("treats expired PENDING codes as null on lookup and rejects pairing with 410", async () => {
    const t0 = new Date("2026-11-28T14:00:00.000Z");
    const requested = await requestTvPairing(db, t0);
    createdDeviceIds.push(requested.id);

    const tExpired = new Date(t0.getTime() + 16 * 60 * 1000);
    const expiredLookup = await getTvDeviceByToken(requested.rawToken, db, tExpired);
    expect(expiredLookup).toBeNull();

    await expect(
      pairTvDeviceByCode(
        adminActor,
        { code: requested.pairingCodeFormatted },
        clientMeta,
        db,
        tExpired,
      ),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof TvPairingCodeError &&
        error.statusCode === 410 &&
        error.userMessagePtBr === TV_PAIRING_INVALID_MESSAGE_PT_BR
      );
    });

    // Missing code rejects with 404
    await expect(
      pairTvDeviceByCode(
        secretaryActor,
        { code: "ZZZ-999" },
        clientMeta,
        db,
        t0,
      ),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof TvPairingCodeError &&
        error.statusCode === 404 &&
        error.userMessagePtBr === TV_PAIRING_INVALID_MESSAGE_PT_BR
      );
    });

    // Revoking non-existent device throws 404
    await expect(
      revokeTvDevice(secretaryActor, generateUuidV7(), clientMeta, db, t0),
    ).rejects.toBeInstanceOf(TvDeviceNotFoundError);
  });

  it("forbids DOCTOR, PSYCHOLOGIST, and inactive SECRETARY with 403", async () => {
    const requested = await requestTvPairing(db);
    createdDeviceIds.push(requested.id);

    for (const unauthorizedActor of [
      doctorActor,
      psychologistActor,
      inactiveSecretaryActor,
    ]) {
      await expect(listTvDevices(unauthorizedActor, db)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
      await expect(
        pairTvDeviceByCode(
          unauthorizedActor,
          { code: requested.pairingCodeFormatted },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        revokeTvDevice(unauthorizedActor, requested.id, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    // Touching lastSeenAt works cleanly on valid ID
    const touchAt = new Date("2026-11-28T16:00:00.000Z");
    await touchTvDeviceLastSeen(requested.id, db, touchAt);
    const [touchedRow] = await db
      .select({ lastSeenAt: tvDisplayDevices.lastSeenAt })
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.id, requested.id))
      .limit(1);
    expect(touchedRow?.lastSeenAt?.toISOString()).toBe(touchAt.toISOString());
  });

  it("keeps full names off the panel by default and expires idle paired TVs", async () => {
    const pairedAt = new Date();
    const requested = await requestTvPairing(db, pairedAt);
    createdDeviceIds.push(requested.id);
    await pairTvDeviceByCode(
      secretaryActor,
      { code: requested.pairingCodeFormatted },
      clientMeta,
      db,
      pairedAt,
    );

    const device = await getTvDeviceByToken(requested.rawToken, db, pairedAt);
    expect(device?.status).toBe("PAIRED");
    const payload = await getPainelCalls(secretaryActor, db);
    expect(payload.fullNamesAllowed).toBe(false);
    for (const item of payload.recentCalls) {
      expect(item.fullDisplayName).toBe(item.privacyDisplayName);
    }

    const muchLater = new Date(pairedAt.getTime() + TV_DEVICE_IDLE_EXPIRY_MS + 1_000);
    await expect(getTvDeviceByToken(requested.rawToken, db, muchLater)).resolves.toBeNull();
  });
});

