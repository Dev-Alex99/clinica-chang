import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, userTermsAcceptances } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { getAuditActionLabel } from "@/lib/audit/audit-actions";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import { createSession, selectActiveClinic } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { listAuditLogs } from "./audit-console-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-audit-console",
};

function adminActor(userId: string): AuthActor {
  return {
    userId,
    roles: ["ADMIN"],
    activeRole: "ADMIN",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

interface AuditSite {
  readonly clinic: TestClinic;
  readonly admin: AuthActor;
  readonly patientId: string;
  /** A PATIENT_VIEWED event about this clinic's patient, written by the clinic's admin. */
  readonly eventId: string;
}

async function auditSite(databases: TestDatabases): Promise<AuditSite> {
  const clinic = await createTestClinic(databases);
  const admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
  const patientId = await clinic.fixtures.patient();
  const event = await clinic.scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: admin.userId,
      actorRole: "ADMIN",
      action: "PATIENT_VIEWED",
      resourceType: "patient",
      resourceId: patientId,
      patientId,
    }),
  );
  return { clinic, admin, patientId, eventId: event.id };
}

describe("audit console of two clinics", () => {
  let databases: TestDatabases;
  let siteA: AuditSite;
  let siteB: AuditSite;

  beforeAll(async () => {
    databases = openTestDatabases();
    siteA = await auditSite(databases);
    siteB = await auditSite(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("stamps every event audited inside a scope with that scope's clinic, without passing it", async () => {
    const [stored] = await databases.owner
      .select({ clinicId: auditLogs.clinicId })
      .from(auditLogs)
      .where(eq(auditLogs.id, siteA.eventId));
    expect(stored?.clinicId).toBe(siteA.clinic.clinicId);

    const event = await siteB.clinic.scope.run((tx) =>
      recordAuditEvent(tx, { action: "REPORT_EXPORTED", resourceType: "clinic_config" }),
    );
    expect(event.clinicId).toBe(siteB.clinic.clinicId);
  });

  it("never returns another clinic's events, not even filtering by that clinic's patient or actor", async () => {
    const consoleB = await listAuditLogs(siteB.clinic.scope, siteB.admin, { limit: 200 });
    expect(consoleB.items.map((item) => item.id)).toContain(siteB.eventId);
    expect(consoleB.items.map((item) => item.id)).not.toContain(siteA.eventId);

    const byPatientOfA = await listAuditLogs(siteB.clinic.scope, siteB.admin, {
      patientId: siteA.patientId,
    });
    expect(byPatientOfA).toMatchObject({ items: [], total: 0 });
    const byActorOfA = await listAuditLogs(siteB.clinic.scope, siteB.admin, {
      actorId: siteA.admin.userId,
    });
    expect(byActorOfA).toMatchObject({ items: [], total: 0 });

    const byPatientInA = await listAuditLogs(siteA.clinic.scope, siteA.admin, {
      patientId: siteA.patientId,
    });
    expect(byPatientInA.items.map((item) => item.id)).toEqual([siteA.eventId]);
    expect(byPatientInA.total).toBe(1);
  });

  it("finds the vital sign reads written before spec 04 under OBSERVATIONS_VIEWED, labelled as such", async () => {
    const legacyEventId = generateUuidV7();
    await databases.owner.insert(auditLogs).values({
      id: legacyEventId,
      clinicId: siteA.clinic.clinicId,
      actorId: siteA.admin.userId,
      action: "VITAL_SIGNS_VIEWED",
      resourceType: "vital_sign_measurement",
      patientId: siteA.patientId,
    });
    const current = await siteA.clinic.scope.run((tx) =>
      recordAuditEvent(tx, {
        actorId: siteA.admin.userId,
        action: "OBSERVATIONS_VIEWED",
        resourceType: "observation",
        patientId: siteA.patientId,
      }),
    );

    const viewed = await listAuditLogs(siteA.clinic.scope, siteA.admin, {
      action: "OBSERVATIONS_VIEWED",
      patientId: siteA.patientId,
    });
    expect(viewed.items.map((item) => item.id).sort()).toEqual([legacyEventId, current.id].sort());
    expect(getAuditActionLabel("VITAL_SIGNS_VIEWED")).toBe(
      getAuditActionLabel("OBSERVATIONS_VIEWED"),
    );

    const byResource = await listAuditLogs(siteA.clinic.scope, siteA.admin, {
      resourceType: "observation",
      patientId: siteA.patientId,
    });
    expect(byResource.items.map((item) => item.id).sort()).toEqual(
      [legacyEventId, current.id].sort(),
    );
  });

  it("hides platform events and shows members entering the clinic (CLINIC_SELECTED)", async () => {
    const memberId = siteA.admin.userId;
    await siteB.clinic.fixtures.member(memberId, { roles: ["SECRETARY"] });

    const platformEventId = generateUuidV7();
    await databases.owner.insert(auditLogs).values({
      id: platformEventId,
      clinicId: null,
      actorId: memberId,
      action: "LOGIN_SUCCESS",
      resourceType: "session",
    });

    await databases.owner
      .insert(userTermsAcceptances)
      .values({ userId: memberId, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      });
    const session = await createSession(
      memberId,
      CLIENT_META.ipAddress,
      CLIENT_META.userAgent,
      databases.app,
    );
    const selected = await selectActiveClinic(
      session.token,
      siteB.clinic.clinicId,
      CLIENT_META,
      databases.app,
    );
    expect(selected.kind).toBe("SELECTED");

    const memberInB = await listAuditLogs(siteB.clinic.scope, siteB.admin, { actorId: memberId });
    expect(memberInB.items.map((item) => item.action)).toEqual(["CLINIC_SELECTED"]);

    const memberInA = await listAuditLogs(siteA.clinic.scope, siteA.admin, {
      actorId: memberId,
      limit: 200,
    });
    expect(memberInA.items.map((item) => item.id)).not.toContain(platformEventId);
    expect(memberInA.items.map((item) => item.action)).not.toContain("CLINIC_SELECTED");
  });
});
