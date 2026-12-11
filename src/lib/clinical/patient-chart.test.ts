import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, encounters } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { loadPatientSafetyFacts } from "@/lib/documents/prescription-issuance";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { grantTestChartAccess } from "@/test/chart-access";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ChartAccessReasonRequiredError, openEncounterChart, openPatientChart, PatientChart } from "./chart-access";
import { hydrateClinicalRecords } from "./clinical-record-reads";

const TWO_DAYS_MS = 2 * 86_400_000;

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

/**
 * The compile-time half of ticket 20: a chart is only what `openPatientChart` or
 * `openEncounterChart` return, and the clinical reads demand one. Never called; `tsc` checks it.
 */
function forgottenChecksDoNotCompile(tx: TenantTx, patientId: string): void {
  // @ts-expect-error an object literal is not a chart: the private field makes the type nominal
  const forged: PatientChart = { patientId, access: { basis: "GRANT", grantId: patientId } };
  // @ts-expect-error the constructor needs the proof only chart-access holds
  const constructed = new PatientChart(Symbol("PatientChart"), patientId, { basis: "GRANT", grantId: patientId });
  // @ts-expect-error reading records by patient id alone skips the chart
  void hydrateClinicalRecords(tx, patientId, undefined);
  // @ts-expect-error the prescription safety facts are chart data too
  void loadPatientSafetyFacts(tx, patientId);
  void forged;
  void constructed;
}

describe("PatientChart: the only key to a patient's clinical data (spec 03, ticket 20)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let owner: AuthActor;
  let colleague: AuthActor;

  async function deniedAuditsOf(patientId: string): Promise<unknown[]> {
    const rows = await databases.owner
      .select({ actorId: auditLogs.actorId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "ACCESS_DENIED")));
    return rows;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    owner = doctorActor(graph);
    colleague = doctorActor(await clinic.fixtures.professional());
  });

  afterAll(async () => {
    await databases.end();
  });

  it("is a nominal type that the clinical reads require", () => {
    expect(typeof forgottenChecksDoNotCompile).toBe("function");
  });

  it("opens for the professional of today's encounter and carries the basis", async () => {
    const chart = await clinic.scope.run((tx) => openPatientChart(tx, owner, graph.patientId));

    expect(chart).toBeInstanceOf(PatientChart);
    expect(chart.patientId).toBe(graph.patientId);
    expect(chart.access).toEqual({ basis: "ASSIGNED_ENCOUNTER", encounterId: graph.encounterId });
  });

  it("refuses without a basis with 403 CHART_ACCESS_REASON_REQUIRED, audited although the transaction rolls back", async () => {
    const error = await rejection(clinic.scope.run((tx) => openPatientChart(tx, colleague, graph.patientId)));

    expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(error).toBeInstanceOf(AuthorizationError);
    expect(error).toMatchObject({ statusCode: 403, code: "CHART_ACCESS_REASON_REQUIRED" });
    expect(await deniedAuditsOf(graph.patientId)).toEqual([
      { actorId: colleague.userId, metadata: { reason: "CHART_ACCESS_REASON_REQUIRED" } },
    ]);
  });

  it("answers 404 for a patient the clinic does not have, before asking for a reason", async () => {
    const error = await rejection(clinic.scope.run((tx) => openPatientChart(tx, colleague, generateUuidV7())));

    expect(error).toBeInstanceOf(PatientNotFoundError);
  });

  it("opens through an encounter only for its own professional, or for anyone holding a grant", async () => {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });

    const own = await clinic.scope.run((tx) => openEncounterChart(tx, owner, encounterId));
    expect(own?.patientId).toBe(patientId);
    expect(await clinic.scope.run((tx) => openEncounterChart(tx, owner, generateUuidV7()))).toBeUndefined();
    expect(
      await rejection(clinic.scope.run((tx) => openEncounterChart(tx, colleague, encounterId))),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);

    await grantTestChartAccess(clinic.scope, colleague, patientId);
    const granted = await clinic.scope.run((tx) => openEncounterChart(tx, colleague, encounterId));
    expect(granted?.access.basis).toBe("GRANT");
  });

  it("asks the encounter's own professional for a reason once the encounter is not today's", async () => {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date(Date.now() - TWO_DAYS_MS) })
      .where(eq(encounters.id, encounterId));

    expect(
      await rejection(clinic.scope.run((tx) => openEncounterChart(tx, owner, encounterId))),
    ).toBeInstanceOf(ChartAccessReasonRequiredError);
  });
});
