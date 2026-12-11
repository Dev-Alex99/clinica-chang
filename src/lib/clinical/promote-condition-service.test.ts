import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, ciap2Codes, cid10Codes, clinicalRecords } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { lockPatient } from "@/db/row-locks";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalRecordNotFoundError, ClinicalValidationError } from "./clinical-errors";
import { getPatientSummary } from "./patient-summary-service";
import { promoteRecordCodeToProblem } from "./promote-condition-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-promote-condition",
};

function todayInBahia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(new Date());
}

/** The codes the graph's draft prontuário carries, as the doctor typed them in A. */
async function codeRecord(
  databases: TestDatabases,
  graph: EncounterGraph,
): Promise<EncounterGraph> {
  await databases.owner
    .update(clinicalRecords)
    .set({ primaryCid10Code: "I10", secondaryCid10Codes: [], ciap2Codes: ["K86"] })
    .where(eq(clinicalRecords.id, graph.clinicalRecordId));
  return graph;
}

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("promoteRecordCodeToProblem (spec 03, D4, ticket 08)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    // A fresh graph per suite: its prontuário is a DRAFT of the graph's doctor.
    graph = await clinicA.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    // CID-10 and CIAP-2 are global catalogues, shared by every clinic.
    await databases.owner
      .insert(cid10Codes)
      .values([{ code: "I10", descriptionPt: "Hipertensão essencial (primária)", category: "I10" }])
      .onConflictDoNothing({ target: cid10Codes.code });
    await databases.owner
      .insert(ciap2Codes)
      .values([
        { code: "K86", descriptionPt: "Hipertensão sem complicações", chapter: "K", component: 7 },
      ])
      .onConflictDoNothing({ target: ciap2Codes.code });
    await databases.owner
      .insert(cid10Codes)
      .values([
        {
          code: "E11",
          descriptionPt: "Diabetes mellitus não-insulino-dependente",
          category: "E11",
        },
      ])
      .onConflictDoNothing({ target: cid10Codes.code });
    await databases.owner
      .insert(ciap2Codes)
      .values([
        {
          code: "T90",
          descriptionPt: "Diabetes não insulino-dependente",
          chapter: "T",
          component: 7,
        },
      ])
      .onConflictDoNothing({ target: ciap2Codes.code });
    await codeRecord(databases, graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates the active problem from a draft prontuário, with the catalogue description and today's date", async () => {
    const [catalogue] = await databases.owner
      .select({ descriptionPt: cid10Codes.descriptionPt })
      .from(cid10Codes)
      .where(eq(cid10Codes.code, "I10"));

    const result = await promoteRecordCodeToProblem(
      clinicA.scope,
      doctor,
      graph.clinicalRecordId,
      { system: "CID10", code: "i10" },
      CLIENT_META,
    );

    expect(result.created).toBe(true);
    expect(result.condition).toMatchObject({
      patientId: graph.patientId,
      cid10Code: "I10",
      ciap2Code: null,
      description: catalogue?.descriptionPt,
      clinicalStatus: "ACTIVE",
      onsetDate: todayInBahia(),
      sourceClinicalRecordId: graph.clinicalRecordId,
    });

    const summary = await getPatientSummary(clinicA.scope, doctor, graph.patientId, {
      encounterId: graph.encounterId,
    });
    expect(summary.medical?.activeProblems).toContainEqual(
      expect.objectContaining({ id: result.condition.id, code: "I10" }),
    );

    const audits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, result.condition.id),
          eq(auditLogs.action, "PATIENT_CONDITION_PROMOTED_FROM_RECORD"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.patientId).toBe(graph.patientId);
    expect(audits[0]?.metadata).toEqual({
      clinicalRecordId: graph.clinicalRecordId,
      codeSystem: "CID10",
      alreadyActive: false,
    });
  });

  it("does not duplicate a code that is already an active problem: it returns the existing one", async () => {
    const first = await promoteRecordCodeToProblem(
      clinicA.scope,
      doctor,
      graph.clinicalRecordId,
      { system: "CIAP2", code: "K86" },
      CLIENT_META,
    );
    const again = await promoteRecordCodeToProblem(
      clinicA.scope,
      doctor,
      graph.clinicalRecordId,
      { system: "CIAP2", code: "K86" },
      CLIENT_META,
    );

    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.condition.id).toBe(first.condition.id);

    const summary = await getPatientSummary(clinicA.scope, doctor, graph.patientId, {
      encounterId: graph.encounterId,
    });
    expect(
      summary.medical?.activeProblems.filter(
        (problem) => problem.description === first.condition.description,
      ),
    ).toHaveLength(1);
  });

  it("creates one active problem when the same code is promoted twice at the same time (review I6)", async () => {
    const fresh = await codeRecord(databases, await clinicA.fixtures.encounterGraph());
    const author = doctorActor(fresh);
    const promote = () =>
      promoteRecordCodeToProblem(
        clinicA.scope,
        author,
        fresh.clinicalRecordId,
        { system: "CID10", code: "I10" },
        CLIENT_META,
      );
    const racers: Promise<unknown>[] = [];

    await clinicA.scope.run(async (tx) => {
      // Holds the patient's lock, so both promotions queue before either reads the problems.
      await lockPatient(tx, fresh.patientId);
      const holder = await backendPid(tx);
      racers.push(
        promote().then(
          (result) => result.created,
          (error: unknown) => error,
        ),
      );
      await waitUntilBlockedBehind(databases.owner, holder, 1);
      racers.push(
        promote().then(
          (result) => result.created,
          (error: unknown) => error,
        ),
      );
      await waitUntilBlockedBehind(databases.owner, holder, 2);
    });

    // Either may take the lock first (a racer already holding KEY SHARE on the patient skips the
    // FIFO tuple queue): exactly one creates, the other finds it.
    expect([...(await Promise.all(racers))].sort()).toEqual([false, true]);
    const summary = await getPatientSummary(clinicA.scope, author, fresh.patientId, {
      encounterId: fresh.encounterId,
    });
    expect(
      summary.medical?.activeProblems.filter((problem) => problem.code === "I10"),
    ).toHaveLength(1);
  });

  it("refuses a code that is not in the catalogue with 422", async () => {
    const error = await rejection(
      promoteRecordCodeToProblem(
        clinicA.scope,
        doctor,
        graph.clinicalRecordId,
        { system: "CID10", code: "Z99.99" },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(ClinicalValidationError);
    expect(error).toMatchObject({ statusCode: 422 });
  });

  it("refuses a catalogue code the prontuário does not carry with 422, so the provenance stays true (review N1)", async () => {
    const error = await rejection(
      promoteRecordCodeToProblem(
        clinicA.scope,
        doctor,
        graph.clinicalRecordId,
        { system: "CID10", code: "E11" },
        CLIENT_META,
      ),
    );
    const asCiap = await rejection(
      promoteRecordCodeToProblem(
        clinicA.scope,
        doctor,
        graph.clinicalRecordId,
        { system: "CIAP2", code: "T90" },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(ClinicalValidationError);
    expect(error).toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O código E11 não consta deste prontuário.",
    });
    expect(asCiap).toBeInstanceOf(ClinicalValidationError);
  });

  it("refuses a secretary with 403", async () => {
    const secretary = secretaryActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));

    const error = await rejection(
      promoteRecordCodeToProblem(
        clinicA.scope,
        secretary,
        graph.clinicalRecordId,
        { system: "CID10", code: "I10" },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(AuthorizationError);
    expect(error).toMatchObject({ statusCode: 403 });
  });

  it("refuses a doctor who is not the author of the prontuário with 403", async () => {
    const other = doctorActor(await clinicA.fixtures.professional({ councilType: "CRM" }));

    const error = await rejection(
      promoteRecordCodeToProblem(
        clinicA.scope,
        other,
        graph.clinicalRecordId,
        { system: "CID10", code: "I10" },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(AuthorizationError);
  });

  it("does not find a prontuário of another clinic (404)", async () => {
    const doctorOfB = doctorActor(await clinicB.fixtures.professional({ councilType: "CRM" }));

    const error = await rejection(
      promoteRecordCodeToProblem(
        clinicB.scope,
        doctorOfB,
        graph.clinicalRecordId,
        { system: "CID10", code: "I10" },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(ClinicalRecordNotFoundError);
  });
});
