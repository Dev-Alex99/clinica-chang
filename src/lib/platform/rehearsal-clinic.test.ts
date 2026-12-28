import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { loginWithPassword } from "@/lib/auth/login-service";
import type { PasswordLoginOutcome } from "@/lib/auth/login-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import type { TestClock } from "@/lib/auth/mfa/test-fixtures";
import { decodeBase32, encodeBase32, generateTotpSecret, totpCodeAt } from "@/lib/auth/mfa/totp";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { provisionClinic } from "./clinic-provisioning";
import {
  lockRehearsalClinic,
  provisionRehearsalClinic,
  RehearsalClinicError,
  teardownRehearsalClinic,
} from "./rehearsal-clinic";
import { REHEARSAL_CLINIC_NAME, REHEARSAL_ROLES, rehearsalEmail } from "./rehearsal-clinic-profile";
import type { RehearsalPayload, RehearsalRole, RehearsalTarget } from "./rehearsal-clinic-profile";

const clientMeta = { ipAddress: "127.0.0.1", userAgent: "vitest-rehearsal" };

function newPayload(): RehearsalPayload {
  const secrets = () => ({
    password: randomBytes(24).toString("base64url"),
    totpSecret: encodeBase32(generateTotpSecret()),
  });
  return {
    version: 1,
    accounts: {
      SECRETARY: secrets(),
      DOCTOR: secrets(),
      PSYCHOLOGIST: secrets(),
      ADMIN: secrets(),
    },
  };
}

describe("rehearsal clinic provisioning (docs/14)", () => {
  let databases: TestDatabases;
  let nextPrefix: () => string;
  let clock: TestClock;

  function newTarget(): RehearsalTarget {
    const id = randomBytes(5).toString("hex");
    return {
      slug: `ensaio-${id}`,
      verificationPrefix: nextPrefix(),
      emailDomain: `ensaio-${id}.invalid`,
    };
  }

  /** Signs in as the role with its password and the code of its TOTP secret. */
  function signIn(
    target: RehearsalTarget,
    payload: RehearsalPayload,
    role: RehearsalRole,
  ): Promise<PasswordLoginOutcome> {
    const secrets = payload.accounts[role];
    clock.advanceSeconds(30);
    return loginWithPassword(
      {
        identifier: rehearsalEmail(role, target),
        password: secrets.password,
        unlockCurrentSession: false,
        totpCode: totpCodeAt(decodeBase32(secrets.totpSecret), clock.unixSeconds()),
      },
      { currentSessionToken: "", clientMeta },
      createMfaTestDependencies(databases.app, clock),
    );
  }

  async function clinicRow(slug: string) {
    const [row] = await databases.owner
      .select({ id: clinics.id, status: clinics.status, phone: clinics.phone })
      .from(clinics)
      .where(eq(clinics.slug, slug));
    return row;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    nextPrefix = await verificationPrefixPicker(databases.owner);
    clock = createTestClock();
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates the clinic and one account per role that signs in with the piped password and TOTP", async () => {
    const target = newTarget();
    const payload = newPayload();

    const result = await provisionRehearsalClinic(databases.owner, payload, "test", target);

    expect(result).toMatchObject({ slug: target.slug, created: 4, updated: 0 });
    expect(await clinicRow(target.slug)).toMatchObject({
      status: "ACTIVE",
      phone: "(71) 0000-0000",
    });
    for (const role of REHEARSAL_ROLES) {
      const outcome = await signIn(target, payload, role);
      if (outcome.kind !== "SUCCESS") {
        throw new Error(`${role} could not sign in: ${outcome.kind}`);
      }
      expect(outcome.clinic?.displayName).toBe(REHEARSAL_CLINIC_NAME);
      expect(outcome.clinics).toHaveLength(1);
      expect(outcome.actor.roles).toEqual([role]);
      expect(outcome.mustChangePassword).toBe(false);
      expect(outcome.termsAcceptanceRequired).toBe(false);
      expect(outcome.mfaSetupRequired).toBe(false);
    }
    const doctor = await signIn(target, payload, "DOCTOR");
    const psychologist = await signIn(target, payload, "PSYCHOLOGIST");
    expect(doctor.kind === "SUCCESS" && doctor.actor.councilType).toBe("CRM");
    expect(psychologist.kind === "SUCCESS" && psychologist.actor.councilType).toBe("CRP");
  });

  it("asks for the second factor: the password alone does not sign in", async () => {
    const target = newTarget();
    const payload = newPayload();
    await provisionRehearsalClinic(databases.owner, payload, "test", target);

    const outcome = await loginWithPassword(
      {
        identifier: rehearsalEmail("SECRETARY", target),
        password: payload.accounts.SECRETARY.password,
        unlockCurrentSession: false,
      },
      { currentSessionToken: "", clientMeta },
      createMfaTestDependencies(databases.app, clock),
    );
    expect(outcome).toEqual({ kind: "MFA_REQUIRED" });
  });

  it("a second run replaces every credential and keeps one clinic", async () => {
    const target = newTarget();
    const first = newPayload();
    const second = newPayload();
    await provisionRehearsalClinic(databases.owner, first, "test", target);

    const result = await provisionRehearsalClinic(databases.owner, second, "test", target);

    expect(result).toMatchObject({ created: 0, updated: 4 });
    expect((await signIn(target, first, "ADMIN")).kind).toBe("INVALID_CREDENTIALS");
    expect((await signIn(target, second, "ADMIN")).kind).toBe("SUCCESS");
  });

  it("refuses a slug held by a clinic that is not the rehearsal clinic", async () => {
    const target = newTarget();
    await provisionClinic(databases.owner, {
      slug: target.slug,
      displayName: "Clínica Real",
      legalName: "Clínica Real Ltda",
      cnpj: "11.444.777/0001-61",
      cnes: "1234567",
      verificationPrefix: target.verificationPrefix,
      source: "test",
    });

    await expect(
      provisionRehearsalClinic(databases.owner, newPayload(), "test", target),
    ).rejects.toMatchObject({ code: "NOT_A_REHEARSAL_CLINIC" });
    await expect(teardownRehearsalClinic(databases.owner, "test", target)).rejects.toMatchObject({
      code: "NOT_A_REHEARSAL_CLINIC",
    });
    expect(await clinicRow(target.slug)).toMatchObject({ status: "ACTIVE" });
  });

  it("refuses an account that also belongs to another clinic, changing nothing", async () => {
    const target = newTarget();
    const payload = newPayload();
    await provisionRehearsalClinic(databases.owner, payload, "test", target);
    const other = await provisionClinic(databases.owner, {
      slug: `outra-${randomBytes(4).toString("hex")}`,
      displayName: "Outra Clínica",
      legalName: "Outra Clínica Ltda",
      cnpj: "11.444.777/0001-61",
      cnes: "1234567",
      verificationPrefix: nextPrefix(),
      admin: { email: rehearsalEmail("DOCTOR", target) },
      source: "test",
    });
    expect(other.admin?.kind).toBe("LINKED");

    const error: unknown = await provisionRehearsalClinic(
      databases.owner,
      newPayload(),
      "test",
      target,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RehearsalClinicError);
    expect(error).toMatchObject({ code: "ACCOUNT_IN_ANOTHER_CLINIC" });
    expect((await signIn(target, payload, "SECRETARY")).kind).toBe("SUCCESS");
  });

  it("refuses a payload without every role or with a short password, before writing", async () => {
    const target = newTarget();
    const payload = newPayload();
    const { ADMIN: _admin, ...withoutAdmin } = payload.accounts;

    await expect(
      provisionRehearsalClinic(
        databases.owner,
        { version: 1, accounts: withoutAdmin },
        "test",
        target,
      ),
    ).rejects.toThrow();
    await expect(
      provisionRehearsalClinic(
        databases.owner,
        {
          ...payload,
          accounts: {
            ...payload.accounts,
            DOCTOR: { ...payload.accounts.DOCTOR, password: "curta" },
          },
        },
        "test",
        target,
      ),
    ).rejects.toThrow();
    expect(await clinicRow(target.slug)).toBeUndefined();
  });

  it("teardown suspends the clinic and deactivates its accounts; provisioning again restores them", async () => {
    const target = newTarget();
    const payload = newPayload();
    await provisionRehearsalClinic(databases.owner, payload, "test", target);

    expect(await teardownRehearsalClinic(databases.owner, "test", target)).toMatchObject({
      suspended: true,
      deactivated: 4,
    });

    expect(await clinicRow(target.slug)).toMatchObject({ status: "SUSPENDED" });
    for (const role of REHEARSAL_ROLES) {
      expect((await signIn(target, payload, role)).kind).toBe("INVALID_CREDENTIALS");
    }
    // The slug no longer leads to a public privacy notice.
    const located = await databases.app.execute(
      sql`SELECT locate_clinic_by_slug(${target.slug}) AS clinic_id`,
    );
    expect(located.rows[0]).toEqual({ clinic_id: null });

    expect(await teardownRehearsalClinic(databases.owner, "test", target)).toMatchObject({
      suspended: false,
      deactivated: 0,
    });
    const again = newPayload();
    await provisionRehearsalClinic(databases.owner, again, "test", target);
    expect(await clinicRow(target.slug)).toMatchObject({ status: "ACTIVE" });
    expect((await signIn(target, again, "PSYCHOLOGIST")).kind).toBe("SUCCESS");
  });

  it("teardown of a clinic that was never provisioned is refused", async () => {
    await expect(
      teardownRehearsalClinic(databases.owner, "test", newTarget()),
    ).rejects.toMatchObject({ code: "CLINIC_NOT_FOUND" });
  });

  it("two simultaneous first provisions both succeed and leave one clinic with one account per role", async () => {
    const target = newTarget();
    const payload = newPayload();

    const results = await Promise.all([
      provisionRehearsalClinic(databases.owner, payload, "test", target),
      provisionRehearsalClinic(databases.owner, payload, "test", target),
    ]);

    expect(results.map((result) => result.clinicId)).toEqual([
      results[0]?.clinicId,
      results[0]?.clinicId,
    ]);
    expect(results.reduce((sum, result) => sum + result.created, 0)).toBe(4);
    for (const role of REHEARSAL_ROLES) {
      expect((await signIn(target, payload, role)).kind).toBe("SUCCESS");
    }
  });

  it("a provision racing a teardown waits for it and leaves the clinic active", async () => {
    const target = newTarget();
    const payload = newPayload();
    const { clinicId } = await provisionRehearsalClinic(databases.owner, payload, "test", target);
    // The racers get their own pool: the holder and the observer take the owner pool's two.
    const racing = openTestDatabases();

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(createTenantScope(clinicId, databases.owner)),
      hold: (tx) => lockRehearsalClinic(tx),
      racers: [
        () => teardownRehearsalClinic(racing.owner, "test", target),
        () => provisionRehearsalClinic(racing.owner, payload, "test", target),
      ],
    }).finally(() => racing.end());

    expect(fulfilledValue(outcomes[0])).toMatchObject({ suspended: true });
    expect(fulfilledValue(outcomes[1])).toMatchObject({ reactivated: true });
    expect(await clinicRow(target.slug)).toMatchObject({ status: "ACTIVE" });
    expect((await signIn(target, payload, "DOCTOR")).kind).toBe("SUCCESS");
  });
});
