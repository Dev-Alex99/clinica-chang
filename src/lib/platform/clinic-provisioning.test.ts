import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { getAdminOverview } from "@/lib/admin/admin-overview-service";
import { loginWithPassword } from "@/lib/auth/login-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { changeOwnPassword } from "@/lib/auth/password-change-service";
import { getSessionActor } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { acceptPlatformTerms } from "@/lib/auth/terms-acceptance-service";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { provisionClinic } from "./clinic-provisioning";
import type { ProvisionClinicInput } from "./clinic-provisioning";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinic-provisioning",
};

function suffix(): string {
  return randomBytes(5).toString("hex");
}

/** A clinic definition with a free slug and a verification prefix nobody else is likely to hold. */
function newClinicInput(overrides: Partial<ProvisionClinicInput> = {}): ProvisionClinicInput {
  const id = suffix();
  return {
    slug: `clinica-${id}`,
    displayName: `Clínica ${id}`,
    legalName: `Clínica ${id} Ltda`,
    cnpj: "11.222.333/0001-81",
    cnes: "1234567",
    verificationPrefix: randomPrefix(),
    admin: { email: `admin.${id}@clinica.local`, fullName: "Administradora Nova" },
    source: "cli",
    ...overrides,
  };
}

let randomPrefix: () => string;

describe("clinic provisioning", () => {
  let databases: TestDatabases;
  const clock = createTestClock();

  beforeAll(async () => {
    databases = openTestDatabases();
    randomPrefix = await verificationPrefixPicker(databases.owner);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lets the new clinic's first ADMIN sign in, replace the temporary password and see an empty clinic with the template catalog", async () => {
    const input = newClinicInput();
    const provisioned = await provisionClinic(databases.owner, input);
    expect(provisioned.admin?.temporaryPassword).toEqual(expect.any(String));
    const temporaryPassword = provisioned.admin?.temporaryPassword ?? "";

    const deps = createMfaTestDependencies(databases.app, clock);
    const login = await loginWithPassword(
      {
        identifier: input.admin?.email ?? "",
        password: temporaryPassword,
        unlockCurrentSession: false,
      },
      { currentSessionToken: "", clientMeta },
      deps,
    );
    if (login.kind !== "SUCCESS") {
      throw new Error(`Expected a successful login, got ${login.kind}`);
    }
    expect(login.mustChangePassword).toBe(true);
    expect(login.clinic?.clinicId).toBe(provisioned.clinicId);
    expect(login.clinic?.displayName).toBe(input.displayName);

    const pendingActor = await getSessionActor(login.session.token, {
      db: databases.app,
      includePendingPasswordChange: true,
      includePendingTermsAcceptance: true,
      includePendingMfaEnrollment: true,
    });
    if (pendingActor === null) {
      throw new Error("Expected the new session to resolve to the clinic's ADMIN");
    }
    expect(pendingActor.roles).toEqual(["ADMIN"]);
    const changed = await changeOwnPassword(
      pendingActor,
      login.session.token,
      { currentPassword: temporaryPassword, newPassword: "Nova!Senha2026" },
      clientMeta,
      databases.app,
    );
    expect(changed).toBe(true);
    expect(
      await acceptPlatformTerms(
        login.session.token,
        { version: CURRENT_PLATFORM_TERMS_VERSION, accepted: true },
        clientMeta,
        { db: databases.app },
      ),
    ).toMatchObject({ kind: "ACCEPTED" });

    const actor = await getSessionActor(login.session.token, {
      db: databases.app,
      includePendingMfaEnrollment: true,
    });
    if (actor === null) {
      throw new Error("Expected the session to work once the password was replaced");
    }
    const scope = createTenantScope(provisioned.clinicId, databases.app);
    const overview = await getAdminOverview(scope, actor);
    expect(overview.specialties.map((specialty) => specialty.code).sort()).toEqual([
      "ALLERGY_IMMUNOLOGY",
      "GENERAL_MEDICINE",
      "PSYCHOLOGY",
      "ULTRASOUND",
    ]);
    expect(overview.rooms.map((room) => room.code)).toEqual([
      "CONS-01",
      "CONS-02",
      "PSI-01",
      "USG-01",
    ]);
    expect(overview.professionals).toEqual([]);
    expect(overview.todayOperationalCounts.totalAppointments).toBe(0);
  });

  it("makes an existing account named as the new clinic's ADMIN replace its password and second factor", async () => {
    const first = newClinicInput();
    const firstClinic = await provisionClinic(databases.owner, first);
    const email = first.admin?.email ?? "";
    const [before] = await databases.owner
      .select()
      .from(users)
      .where(eq(users.id, firstClinic.admin?.userId ?? ""));
    await databases.owner
      .update(users)
      .set({ mustChangePassword: false, mfaRequired: false })
      .where(eq(users.id, before?.id ?? ""));

    const second = await provisionClinic(
      databases.owner,
      newClinicInput({ admin: { email: email.toUpperCase(), fullName: "Outro Nome" } }),
    );

    expect(second.admin?.userId).toBe(before?.id);
    const newPassword = second.admin?.temporaryPassword;
    expect(newPassword).toEqual(expect.any(String));
    const [after] = await databases.owner
      .select()
      .from(users)
      .where(eq(users.id, before?.id ?? ""));
    expect(after?.passwordHash).not.toBe(before?.passwordHash);
    expect(after?.fullName).toBe(before?.fullName);
    expect(after?.mustChangePassword).toBe(true);
    expect(after?.mfaRequired).toBe(true);
    expect(after?.mfaEnabled).toBe(false);
    const login = await loginWithPassword(
      { identifier: email, password: newPassword ?? "", unlockCurrentSession: false },
      { currentSessionToken: "", clientMeta },
      createMfaTestDependencies(databases.app, clock),
    );
    expect(login.kind).toBe("SUCCESS");
  });

  it("rejects a slug or a verification prefix another clinic holds, and creates nothing", async () => {
    const first = newClinicInput();
    await provisionClinic(databases.owner, first);

    const sameSlug = newClinicInput({ slug: first.slug });
    await expect(provisionClinic(databases.owner, sameSlug)).rejects.toMatchObject({
      code: "SLUG_TAKEN",
    });
    const samePrefix = newClinicInput({ verificationPrefix: first.verificationPrefix });
    await expect(provisionClinic(databases.owner, samePrefix)).rejects.toMatchObject({
      code: "PREFIX_TAKEN",
    });

    const leftovers = await databases.owner
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.email, [sameSlug.admin?.email ?? "", samePrefix.admin?.email ?? ""]));
    expect(leftovers).toEqual([]);
  });
});
