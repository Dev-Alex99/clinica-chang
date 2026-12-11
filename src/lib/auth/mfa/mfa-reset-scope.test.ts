import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  confirmMfaEnrollment,
  getMfaStatus,
  resetUserMfa,
  startMfaEnrollment,
} from "./mfa-service";
import type { MfaDependencies } from "./mfa-service";
import { createMfaTestDependencies, createTestClock } from "./test-fixtures";
import { decodeBase32, totpCodeAt } from "./totp";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-mfa-reset-scope",
};

function actorOf(userId: string, role: Role): AuthActor {
  return {
    userId,
    roles: [role],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("an ADMIN resets the second factor only of an account of their clinic alone (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let adminKey: Buffer;
  const clock = createTestClock();
  let deps: MfaDependencies;

  async function enroll(actor: AuthActor): Promise<Buffer> {
    const { secret } = await startMfaEnrollment(actor, deps);
    const key = decodeBase32(secret);
    clock.advanceSeconds(30);
    await confirmMfaEnrollment(
      actor,
      { code: totpCodeAt(key, clock.unixSeconds()) },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    return key;
  }

  function adminCode(): { code: string } {
    clock.advanceSeconds(30);
    return { code: totpCodeAt(adminKey, clock.unixSeconds()) };
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    deps = createMfaTestDependencies(databases.app, clock);
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    adminKey = await enroll(adminA);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("refuses an account that also belongs to another clinic, keeps its factor and audits the denial", async () => {
    const sharedId = await clinicB.fixtures.user({ roles: ["DOCTOR"] });
    await clinicA.fixtures.member(sharedId, { roles: ["DOCTOR"] });
    const shared = actorOf(sharedId, "DOCTOR");
    await enroll(shared);

    await expect(
      resetUserMfa(clinicA.scope, adminA, sharedId, adminCode(), clientMeta, deps),
    ).rejects.toMatchObject({
      code: "MFA_RESET_SHARED_ACCOUNT",
      status: 409,
    });

    expect(await getMfaStatus(shared, deps)).toMatchObject({ enabled: true });
    const denials = await clinicA.scope.run((tx) =>
      tx
        .select({ metadata: auditLogs.metadata })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorId, adminA.userId),
            eq(auditLogs.action, "ACCESS_DENIED"),
            eq(auditLogs.resourceId, sharedId),
          ),
        ),
    );
    expect(denials).toEqual([
      { metadata: { reason: "MFA reset of an account shared with another clinic" } },
    ]);
  });

  it("answers not found for a member of another clinic only, as for an unknown id", async () => {
    const otherId = await clinicB.fixtures.user({ roles: ["SECRETARY"] });
    await expect(
      resetUserMfa(clinicA.scope, adminA, otherId, adminCode(), clientMeta, deps),
    ).rejects.toMatchObject({
      code: "MFA_USER_NOT_FOUND",
      status: 404,
    });
    await expect(
      resetUserMfa(
        clinicA.scope,
        adminA,
        "01900000-0000-7000-8000-000000000000",
        adminCode(),
        clientMeta,
        deps,
      ),
    ).rejects.toMatchObject({ code: "MFA_USER_NOT_FOUND", status: 404 });
  });

  it("still resets an account that belongs to the clinic alone", async () => {
    const ownId = await clinicA.fixtures.user({ roles: ["PSYCHOLOGIST"] });
    const own = actorOf(ownId, "PSYCHOLOGIST");
    await enroll(own);

    await resetUserMfa(clinicA.scope, adminA, ownId, adminCode(), clientMeta, deps);

    expect(await getMfaStatus(own, deps)).toMatchObject({ enabled: false, required: true });
  });

  it("audits the reset and a non-ADMIN's denied attempt in the clinic, where its audit console sees them", async () => {
    const ownId = await clinicA.fixtures.user({ roles: ["DOCTOR"] });
    await enroll(actorOf(ownId, "DOCTOR"));
    const secretary = actorOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");

    await expect(
      resetUserMfa(clinicA.scope, secretary, ownId, adminCode(), clientMeta, deps),
    ).rejects.toMatchObject({
      statusCode: 403,
    });
    await resetUserMfa(clinicA.scope, adminA, ownId, adminCode(), clientMeta, deps);

    const seenByClinic = await clinicA.scope.run((tx) =>
      tx
        .select({ actorId: auditLogs.actorId, action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.resourceId, ownId))
        .orderBy(auditLogs.createdAt),
    );
    expect(seenByClinic).toEqual([
      { actorId: secretary.userId, action: "ACCESS_DENIED" },
      { actorId: adminA.userId, action: "MFA_RESET" },
    ]);
  });
});
