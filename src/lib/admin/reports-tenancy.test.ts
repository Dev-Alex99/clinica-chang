import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appointments } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { getAdminOverview } from "./admin-overview-service";
import { exportDailyOperationalReportCsv, getDailyOperationalReport } from "./reports-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-reports-tenancy",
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

interface ReportSite {
  readonly clinic: TestClinic;
  readonly admin: AuthActor;
  readonly graph: EncounterGraph;
}

/** A clinic with one checked-in encounter today and one cancelled appointment today. */
async function reportSite(databases: TestDatabases): Promise<ReportSite> {
  const clinic = await createTestClinic(databases);
  const admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
  const graph = await clinic.fixtures.encounterGraph();
  const start = new Date();
  await clinic.scope.run((tx) =>
    tx.insert(appointments).values({
      id: generateUuidV7(),
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
      scheduledStart: start,
      scheduledEnd: new Date(start.getTime() + 30 * 60_000),
      status: "CANCELLED",
      createdBy: graph.userId,
    }),
  );
  return { clinic, admin, graph };
}

describe("daily report and /admin overview of two clinics", () => {
  let databases: TestDatabases;
  let siteA: ReportSite;
  let siteB: ReportSite;

  beforeAll(async () => {
    databases = openTestDatabases();
    siteA = await reportSite(databases);
    siteB = await reportSite(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("counts only the active clinic's appointments and encounters in the daily report", async () => {
    for (const [own, other] of [
      [siteA, siteB],
      [siteB, siteA],
    ] as const) {
      const report = await getDailyOperationalReport(own.clinic.scope, own.admin);
      expect(report.professionals.map((row) => row.professionalId)).toEqual([
        own.graph.professionalId,
      ]);
      expect(report.professionals.map((row) => row.professionalId)).not.toContain(
        other.graph.professionalId,
      );
      expect(report.totals).toMatchObject({ waitingCount: 1, cancelledCount: 1, finishedCount: 0 });
    }

    const exported = await exportDailyOperationalReportCsv(
      siteB.clinic.scope,
      siteB.admin,
      {},
      CLIENT_META,
    );
    expect(exported.report.professionals).toHaveLength(1);
  });

  it("shows only the active clinic's team, rooms and today's counts in the overview", async () => {
    const overview = await getAdminOverview(siteB.clinic.scope, siteB.admin);

    expect(overview.professionals.map((row) => row.id)).toEqual([siteB.graph.professionalId]);
    expect(overview.rooms.map((row) => row.id)).toEqual([siteB.graph.roomId]);
    expect(overview.specialties.map((row) => row.id)).toEqual([siteB.graph.specialtyId]);
    expect(overview.todayOperationalCounts).toMatchObject({
      totalAppointments: 2,
      waiting: 1,
      inProgress: 0,
      finished: 0,
    });
  });
});
