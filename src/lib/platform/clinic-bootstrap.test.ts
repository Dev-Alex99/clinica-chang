import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { ClinicId } from "@/db/clinic-id";
import { auditLogs, rooms, specialties } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { loginWithPassword } from "@/lib/auth/login-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { bootstrapClinic } from "./clinic-bootstrap";
import { provisionClinic } from "./clinic-provisioning";

function suffix(): string {
  return randomBytes(5).toString("hex");
}

/**
 * The deploy bootstrap (docker/bootstrap.mjs) runs on every container start for clinic nº 1; here
 * it runs against a fresh clinic so the shared test database's clinic nº 1 is left alone.
 */
describe("deploy bootstrap of a clinic", () => {
  let databases: TestDatabases;
  let randomPrefix: () => string;

  beforeAll(async () => {
    databases = openTestDatabases();
    randomPrefix = await verificationPrefixPicker(databases.owner);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function emptyClinic(): Promise<ClinicId> {
    const id = suffix();
    const provisioned = await provisionClinic(databases.owner, {
      slug: `bootstrap-${id}`,
      displayName: `Clínica Bootstrap ${id}`,
      legalName: `Clínica Bootstrap ${id} Ltda`,
      cnpj: "11444777000161",
      cnes: "1234567",
      verificationPrefix: randomPrefix(),
      seedTemplate: false,
      source: "test",
    });
    return provisioned.clinicId;
  }

  it("seeds the template once and creates the first ADMIN-doctor, who signs in with the deploy password", async () => {
    const clinicId = await emptyClinic();
    const admin = {
      email: `fundador.${suffix()}@clinicachang.local`,
      password: "Senha-Do-Deploy-2026",
      fullName: "Dr. Fundador",
      crm: "54321",
      signatureTitle: "Dr. Fundador — CRM-BA 54321",
    };

    expect(await bootstrapClinic(databases.owner, clinicId, admin)).toEqual({
      templateSeeded: true,
      adminCreated: true,
    });
    // An administrator deletes a template room; restarting the container must not bring it back.
    // The owner bypasses RLS: name the clinic, or every concurrent test clinic loses its room.
    await createTenantScope(clinicId, databases.owner).run((tx) =>
      tx.delete(rooms).where(and(eq(rooms.clinicId, clinicId), eq(rooms.code, "CONS-02"))),
    );
    expect(await bootstrapClinic(databases.owner, clinicId, admin)).toEqual({
      templateSeeded: false,
      adminCreated: false,
    });

    const roomCodes = await databases.owner
      .select({ code: rooms.code })
      .from(rooms)
      .where(eq(rooms.clinicId, clinicId));
    expect(roomCodes.map((room) => room.code).sort()).toEqual(["CONS-01", "PSI-01", "USG-01"]);
    const specialtyCodes = await databases.owner
      .select({ code: specialties.code })
      .from(specialties)
      .where(eq(specialties.clinicId, clinicId));
    expect(specialtyCodes).toHaveLength(4);

    const login = await loginWithPassword(
      { identifier: admin.email, password: admin.password, unlockCurrentSession: false },
      {
        currentSessionToken: "",
        clientMeta: { ipAddress: "127.0.0.1", userAgent: "vitest-bootstrap" },
      },
      createMfaTestDependencies(databases.app, createTestClock()),
    );
    expect(login).toMatchObject({
      kind: "SUCCESS",
      mustChangePassword: false,
      clinic: { clinicId },
      actor: { councilType: "CRM", councilNumber: "54321" },
    });
    expect(login.kind === "SUCCESS" ? [...login.actor.roles].sort() : []).toEqual([
      "ADMIN",
      "DOCTOR",
    ]);
    const audits = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.clinicId, clinicId), eq(auditLogs.action, "PLATFORM_ADMIN_BOOTSTRAPPED")),
      );
    expect(audits).toHaveLength(1);
  });

  it("refuses a bare user name as the first administrator's e-mail, before touching the clinic", async () => {
    const clinicId = await emptyClinic();
    const admin = {
      email: `fundador.${suffix()}`,
      password: "Senha-Do-Deploy-2026",
      fullName: "Dr. Fundador",
      crm: "54321",
    };

    await expect(bootstrapClinic(databases.owner, clinicId, admin)).rejects.toBeInstanceOf(
      ZodError,
    );
    const roomCodes = await databases.owner
      .select({ code: rooms.code })
      .from(rooms)
      .where(eq(rooms.clinicId, clinicId));
    expect(roomCodes).toEqual([]);
  });

  it("without deploy admin settings it only seeds the template", async () => {
    const clinicId = await emptyClinic();

    expect(await bootstrapClinic(databases.owner, clinicId, null)).toEqual({
      templateSeeded: true,
      adminCreated: false,
    });
  });
});
