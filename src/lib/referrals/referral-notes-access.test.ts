import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { grantChartAccess } from "@/lib/clinical/chart-access-service";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createReferral, listReferrals } from "./referral-service";

const META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-referral-notes" };
const NOTES = "Suspeita de arritmia; avaliar com Holter.";

describe("referral notes reach only the author, the target or a chart opened for the patient (review P1)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let author: AuthActor;
  let target: AuthActor;
  let referralId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    author = doctorActor(graph);
    target = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));
    const referral = await createReferral(
      clinic.scope,
      author,
      {
        patientId: graph.patientId,
        sourceEncounterId: graph.encounterId,
        kind: "INTERNAL_REFERRAL",
        urgency: "SCHEDULED",
        targetProfessionalId: target.professionalId ?? undefined,
        notes: NOTES,
      },
      META,
    );
    referralId = referral.id;
  });

  afterAll(async () => {
    await databases.end();
  });

  async function notesSeenBy(actor: AuthActor): Promise<string | null | undefined> {
    const items = await listReferrals(clinic.scope, actor, {}, META);
    return items.find((item) => item.id === referralId)?.notes;
  }

  async function notesAuditsOf(
    actor: AuthActor,
  ): Promise<readonly { readonly patientId: string | null }[]> {
    return databases.owner
      .select({ patientId: auditLogs.patientId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, actor.userId),
          eq(auditLogs.action, "INTERNAL_REFERRAL_NOTES_VIEWED"),
        ),
      );
  }

  it("hides the notes from a doctor with no part in the referral and no chart access, and audits nothing", async () => {
    const bystander = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));

    expect(await notesSeenBy(bystander)).toBeNull();
    expect(await notesAuditsOf(bystander)).toEqual([]);
  });

  it("shows them to that doctor once the chart is opened with a reason, and audits the read", async () => {
    const bystander = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));
    await grantChartAccess(
      clinic.scope,
      bystander,
      { patientId: graph.patientId, reasonCode: "CARE_COORDINATION" },
      META,
    );

    expect(await notesSeenBy(bystander)).toBe(NOTES);
    expect(await notesAuditsOf(bystander)).toEqual([{ patientId: graph.patientId }]);
  });

  it("shows them to the author and the target, with the read audited", async () => {
    expect(await notesSeenBy(author)).toBe(NOTES);
    expect(await notesSeenBy(target)).toBe(NOTES);
    expect(await notesAuditsOf(target)).toEqual([{ patientId: graph.patientId }]);
  });

  it("never shows them to the reception", async () => {
    const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));

    expect(await notesSeenBy(secretary)).toBeNull();
    expect(await notesAuditsOf(secretary)).toEqual([]);
  });
});
