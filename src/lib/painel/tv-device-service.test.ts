import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, tvDisplayDevices, tvPairingRequests } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getPainelCalls, getPainelCallsForTvDevice } from "@/lib/painel/painel-service";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import {
  DEFAULT_TV_DEVICE_LABEL,
  getTvDeviceByToken,
  hashTvDeviceToken,
  listTvDevices,
  pairTvDeviceByCode,
  requestTvPairing,
  revokeTvDevice,
  touchTvDeviceLastSeen,
  TV_DEVICE_IDLE_EXPIRY_MS,
  TV_PAIRING_INVALID_MESSAGE_PT_BR,
  TvDeviceNotFoundError,
  TvPairingCodeError,
} from "./tv-device-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-tv-device-service",
};

const MINUTE_MS = 60 * 1000;

/**
 * Pairing requests live in one global table that every parallel test file writes to, and any new
 * request prunes the ones that expired over an hour ago on the database clock. A request made at a
 * fixed past date is already expired for the others, so its times start from the real clock.
 */
function minutesAfter(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * MINUTE_MS);
}

function pairingCodeError(statusCode: 404 | 410) {
  return (error: unknown): boolean =>
    error instanceof TvPairingCodeError &&
    error.statusCode === statusCode &&
    error.userMessagePtBr === TV_PAIRING_INVALID_MESSAGE_PT_BR;
}

describe("TV display device pairing service integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let inactiveSecretaryActor: AuthActor;

  async function staff(role: Role, isActive = true): Promise<AuthActor> {
    return {
      userId: await clinic.fixtures.user({ roles: [role] }),
      roles: [role],
      activeRole: role,
      isActive,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    secretaryActor = await staff("SECRETARY");
    adminActor = await staff("ADMIN");
    doctorActor = await staff("DOCTOR");
    psychologistActor = await staff("PSYCHOLOGIST");
    inactiveSecretaryActor = await staff("SECRETARY", false);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function auditOf(action: "TV_DEVICE_PAIRED" | "TV_DEVICE_REVOKED", deviceId: string) {
    const [row] = await databases.owner
      .select({
        actorId: auditLogs.actorId,
        actorRole: auditLogs.actorRole,
        clinicId: auditLogs.clinicId,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, action),
          eq(auditLogs.resourceType, "tv_display_device"),
          eq(auditLogs.resourceId, deviceId),
        ),
      )
      .limit(1);
    return row;
  }

  it("executes full TV pairing lifecycle: PENDING -> PAIRED -> authorized painel read -> REVOKED with audit logs", async () => {
    const t0 = new Date();

    // 1. Request pairing: a global request, before any clinic claims the TV
    const requested = await requestTvPairing(databases.app, t0);

    expect(requested.pairingCodeFormatted).toMatch(
      /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$/,
    );
    expect(requested.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(requested.expiresAt.getTime()).toBe(t0.getTime() + 15 * 60 * 1000);

    // The request stores only the SHA-256 of the token, never the raw token
    const [requestRow] = await databases.owner
      .select()
      .from(tvPairingRequests)
      .where(eq(tvPairingRequests.id, requested.id))
      .limit(1);
    expect(requestRow?.deviceTokenHash).toBe(hashTvDeviceToken(requested.rawToken));
    expect(requestRow?.deviceTokenHash).not.toBe(requested.rawToken);

    // 2. Lookup by token while PENDING
    const pendingLookup = await getTvDeviceByToken(requested.rawToken, databases.app, t0);
    expect(pendingLookup).toEqual({
      status: "PENDING",
      pairingCodeFormatted: requested.pairingCodeFormatted,
      pairingExpiresAt: requested.expiresAt,
    });

    // 3. Secretary pairs by code (with hyphen and mixed case/spaces)
    const tPair = minutesAfter(t0, 3);
    const messyCode = `  ${requested.pairingCodeFormatted.toLowerCase()}  `;
    const paired = await pairTvDeviceByCode(
      clinic.scope,
      secretaryActor,
      { code: messyCode, label: "TV Recepção Térreo" },
      clientMeta,
      tPair,
    );

    expect(paired.status).toBe("PAIRED");
    expect(paired.label).toBe("TV Recepção Térreo");
    expect(paired.pairedByUserId).toBe(secretaryActor.userId);
    expect(paired.pairedAt?.toISOString()).toBe(tPair.toISOString());
    expect("deviceTokenHash" in paired).toBe(false);

    const pairedAudit = await auditOf("TV_DEVICE_PAIRED", paired.id);
    expect(pairedAudit).toEqual({
      actorId: secretaryActor.userId,
      actorRole: "SECRETARY",
      clinicId: clinic.clinicId,
    });

    // 4. Token validates as PAIRED and can read painel calls + updates lastSeenAt
    const pairedLookup = await getTvDeviceByToken(requested.rawToken, databases.app, tPair);
    if (pairedLookup?.status !== "PAIRED") {
      throw new Error("Expected the TV to be paired");
    }
    expect(pairedLookup.id).toBe(paired.id);
    expect(pairedLookup.label).toBe("TV Recepção Térreo");

    const tPoll = minutesAfter(t0, 5);
    const painelPayload = await getPainelCallsForTvDevice(pairedLookup, tPoll);
    expect(painelPayload.dateBahia).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const activeDevices = await listTvDevices(clinic.scope, secretaryActor);
    const listed = activeDevices.find((d) => d.id === paired.id);
    expect(listed?.lastSeenAt?.toISOString()).toBe(tPoll.toISOString());
    expect(listed !== undefined && "deviceTokenHash" in listed).toBe(false);

    // The code was consumed: pairing it again finds nothing
    await expect(
      pairTvDeviceByCode(
        clinic.scope,
        secretaryActor,
        { code: requested.pairingCodeFormatted },
        clientMeta,
        tPoll,
      ),
    ).rejects.toSatisfy(pairingCodeError(404));

    // 5. Secretary revokes the TV
    const tRevoke = minutesAfter(t0, 10);
    const revoked = await revokeTvDevice(
      clinic.scope,
      secretaryActor,
      paired.id,
      clientMeta,
      tRevoke,
    );
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.revokedAt?.toISOString()).toBe(tRevoke.toISOString());

    const revokedAudit = await auditOf("TV_DEVICE_REVOKED", paired.id);
    expect(revokedAudit).toEqual({
      actorId: secretaryActor.userId,
      actorRole: "SECRETARY",
      clinicId: clinic.clinicId,
    });

    // Revoked token resolves as REVOKED and is denied painel calls
    const revokedLookup = await getTvDeviceByToken(requested.rawToken, databases.app, tRevoke);
    if (revokedLookup?.status !== "REVOKED") {
      throw new Error("Expected the TV to be revoked");
    }
    await expect(getPainelCallsForTvDevice(revokedLookup, tRevoke)).rejects.toBeInstanceOf(
      AuthorizationError,
    );

    const afterRevokeList = await listTvDevices(clinic.scope, adminActor);
    expect(afterRevokeList.some((d) => d.id === paired.id)).toBe(false);
  });

  it("treats expired PENDING codes as null on lookup and rejects pairing with 410", async () => {
    const t0 = new Date();
    const requested = await requestTvPairing(databases.app, t0);

    const tExpired = minutesAfter(t0, 16);
    expect(await getTvDeviceByToken(requested.rawToken, databases.app, tExpired)).toBeNull();

    await expect(
      pairTvDeviceByCode(
        clinic.scope,
        adminActor,
        { code: requested.pairingCodeFormatted },
        clientMeta,
        tExpired,
      ),
    ).rejects.toSatisfy(pairingCodeError(410));

    await expect(
      pairTvDeviceByCode(clinic.scope, secretaryActor, { code: "ZZZ-999" }, clientMeta, t0),
    ).rejects.toSatisfy(pairingCodeError(404));

    await expect(
      revokeTvDevice(clinic.scope, secretaryActor, generateUuidV7(), clientMeta, t0),
    ).rejects.toBeInstanceOf(TvDeviceNotFoundError);
  });

  it("prunes expired pairing requests on the database clock, not on the caller's", async () => {
    const live = await requestTvPairing(databases.app);

    // A caller whose clock runs two hours ahead would see `live` as expired over an hour ago.
    await requestTvPairing(databases.app, minutesAfter(new Date(), 120));

    const paired = await pairTvDeviceByCode(clinic.scope, secretaryActor, {
      code: live.pairingCodeFormatted,
    });
    expect(paired.status).toBe("PAIRED");
  });

  it("forbids DOCTOR, PSYCHOLOGIST, and inactive SECRETARY with 403", async () => {
    const requested = await requestTvPairing(databases.app);
    const paired = await pairTvDeviceByCode(clinic.scope, secretaryActor, {
      code: requested.pairingCodeFormatted,
    });

    for (const unauthorizedActor of [doctorActor, psychologistActor, inactiveSecretaryActor]) {
      await expect(listTvDevices(clinic.scope, unauthorizedActor)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
      await expect(
        pairTvDeviceByCode(clinic.scope, unauthorizedActor, {
          code: requested.pairingCodeFormatted,
        }),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        revokeTvDevice(clinic.scope, unauthorizedActor, paired.id, clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    const device = await getTvDeviceByToken(requested.rawToken, databases.app);
    if (device?.status !== "PAIRED") {
      throw new Error("Expected the TV to be paired");
    }
    const touchAt = new Date();
    await touchTvDeviceLastSeen(device, touchAt);
    const [touchedRow] = await databases.owner
      .select({ lastSeenAt: tvDisplayDevices.lastSeenAt, label: tvDisplayDevices.label })
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.id, paired.id))
      .limit(1);
    expect(touchedRow).toEqual({ lastSeenAt: touchAt, label: DEFAULT_TV_DEVICE_LABEL });
  });

  it("keeps full names off the panel by default and expires idle paired TVs", async () => {
    const pairedAt = new Date();
    const requested = await requestTvPairing(databases.app, pairedAt);
    await pairTvDeviceByCode(
      clinic.scope,
      secretaryActor,
      { code: requested.pairingCodeFormatted },
      clientMeta,
      pairedAt,
    );

    const device = await getTvDeviceByToken(requested.rawToken, databases.app, pairedAt);
    expect(device?.status).toBe("PAIRED");
    const payload = await getPainelCalls(clinic.scope, secretaryActor);
    expect(payload.fullNamesAllowed).toBe(false);
    for (const item of payload.recentCalls) {
      expect(item.fullDisplayName).toBe(item.privacyDisplayName);
    }

    const muchLater = new Date(pairedAt.getTime() + TV_DEVICE_IDLE_EXPIRY_MS + 1_000);
    await expect(
      getTvDeviceByToken(requested.rawToken, databases.app, muchLater),
    ).resolves.toBeNull();
  });
});
