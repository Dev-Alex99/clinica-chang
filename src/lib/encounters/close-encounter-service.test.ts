import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { auditLogs } from "@/db/schema";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { AuthActor } from "@/lib/auth/roles";
import {
  ClinicalRecordStaleError,
  getClinicalRecordById,
  updateClinicalRecord,
} from "@/lib/clinical/clinical-service";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { listReferrals } from "@/lib/referrals/referral-service";
import {
  CLOSE_TEST_CID,
  consultInProgress,
  ensureCloseTestCid,
  secondConsultOf,
  waitingPatient,
} from "@/test/close-encounter-fixtures";
import type { ConsultInProgress } from "@/test/close-encounter-fixtures";
import { lockProfessionalQueue } from "@/db/row-locks";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { closeEncounter } from "./close-encounter-service";
import { listEncounters } from "./encounter-service";
import { CLINIC_QUEUE_CHANNEL, queueEventPayloadSchema } from "./sse-hub";
import type { QueueEventPayload } from "./sse-hub";

const viaMetadataSchema = z.object({ via: z.string().optional() });

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-close-encounter",
};

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("closeEncounter: Assinar, finalizar e chamar próximo (spec 03, D10, ticket 16)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    await ensureCloseTestCid(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  async function viaOf(
    resourceId: string,
    action: "CLINICAL_RECORD_SIGNED" | "ENCOUNTER_STATUS_CHANGE",
  ): Promise<unknown[]> {
    const rows = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, resourceId), eq(auditLogs.action, action)));
    return rows.map((row) => viaMetadataSchema.parse(row.metadata).via);
  }

  it("signs, promotes the CID, suggests the return, finishes and calls the next patient by legal priority", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    await waitingPatient(clinic, databases, consult.graph, "NORMAL");
    const priority = await waitingPatient(clinic, databases, consult.graph, "PRIORITY_LEGAL");

    const result = await closeEncounter(
      clinic.scope,
      consult.doctor,
      consult.graph.encounterId,
      {
        recordExpectedUpdatedAt: consult.recordUpdatedAt,
        encounterVersion: consult.encounterVersion,
        followUp: { days: 30 },
        promotePrimaryCid: true,
        callNext: true,
      },
      CLIENT_META,
    );

    expect(result.encounter).toMatchObject({ id: consult.graph.encounterId, status: "FINISHED" });
    expect(result.nextCalled).toEqual({
      encounterId: priority,
      queueNumber: expect.any(String),
      patientDisplayName: "Paciente de Teste",
    });

    const record = await getClinicalRecordById(
      clinic.scope,
      consult.doctor,
      consult.graph.clinicalRecordId,
      CLIENT_META,
    );
    expect(record.status).toBe("SIGNED");

    const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const suggestions = await listReferrals(clinic.scope, secretary, { kind: "RETURN_SUGGESTION" });
    expect(
      suggestions.filter((item) => item.sourceEncounterId === consult.graph.encounterId),
    ).toEqual([
      expect.objectContaining({
        suggestedDays: 30,
        targetSpecialtyId: consult.graph.specialtyId,
        status: "PENDING",
      }),
    ]);

    const summary = await getPatientSummary(clinic.scope, consult.doctor, consult.graph.patientId, {
      encounterId: consult.graph.encounterId,
    });
    expect(summary.medical?.activeProblems).toContainEqual(
      expect.objectContaining({ code: CLOSE_TEST_CID }),
    );

    const queue = await listEncounters(clinic.scope, consult.doctor, {});
    expect(queue.find((item) => item.id === priority)?.status).toBe("CALLED");

    expect(await viaOf(consult.graph.clinicalRecordId, "CLINICAL_RECORD_SIGNED")).toEqual([
      "ONE_CLICK_CLOSE",
    ]);
    expect(await viaOf(consult.graph.encounterId, "ENCOUNTER_STATUS_CHANGE")).toContain(
      "ONE_CLICK_CLOSE",
    );
  });

  async function suggestionsOf(encounterId: string): Promise<readonly unknown[]> {
    const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const suggestions = await listReferrals(clinic.scope, secretary, { kind: "RETURN_SUGGESTION" });
    return suggestions.filter((item) => item.sourceEncounterId === encounterId);
  }

  async function statusOf(encounterId: string, doctor: AuthActor): Promise<string | undefined> {
    const queue = await listEncounters(clinic.scope, doctor, {});
    return queue.find((item) => item.id === encounterId)?.status;
  }

  it("with a draft version conflict, signs nothing, suggests no return and does not finish", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    const waiting = await waitingPatient(clinic, databases, consult.graph);
    // The draft was saved again in another window after the doctor reviewed it.
    await updateClinicalRecord(
      clinic.scope,
      consult.doctor,
      consult.graph.clinicalRecordId,
      { plan: "Repouso." },
      CLIENT_META,
    );

    const error = await rejection(
      closeEncounter(
        clinic.scope,
        consult.doctor,
        consult.graph.encounterId,
        {
          recordExpectedUpdatedAt: consult.recordUpdatedAt,
          encounterVersion: consult.encounterVersion,
          followUp: { days: 30 },
          promotePrimaryCid: true,
          callNext: true,
        },
        CLIENT_META,
      ),
    );

    expect(error).toBeInstanceOf(ClinicalRecordStaleError);
    const record = await getClinicalRecordById(
      clinic.scope,
      consult.doctor,
      consult.graph.clinicalRecordId,
      CLIENT_META,
    );
    expect(record.status).toBe("DRAFT");
    expect(await suggestionsOf(consult.graph.encounterId)).toEqual([]);
    expect(await statusOf(consult.graph.encounterId, consult.doctor)).toBe("IN_PROGRESS");
    expect(await statusOf(waiting, consult.doctor)).toBe("WAITING");
    expect(await viaOf(consult.graph.clinicalRecordId, "CLINICAL_RECORD_SIGNED")).toEqual([]);
  });

  it("with followUp null, creates no return suggestion; with an empty queue, calls nobody", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);

    const result = await closeEncounter(
      clinic.scope,
      consult.doctor,
      consult.graph.encounterId,
      {
        recordExpectedUpdatedAt: consult.recordUpdatedAt,
        encounterVersion: consult.encounterVersion,
        followUp: null,
        promotePrimaryCid: false,
        callNext: true,
      },
      CLIENT_META,
    );

    expect(result.encounter.status).toBe("FINISHED");
    expect(result.nextCalled).toBeNull();
    expect(await suggestionsOf(consult.graph.encounterId)).toEqual([]);
  });

  it("two concurrent closes never call the same patient, nor two patients for one doctor (review I6)", async () => {
    // Two doctors, each closing a consultation while the other one does; doctor A also has a
    // second consultation open in another tab, closed at the same moment.
    const doctorA = await consultInProgress(clinic, CLIENT_META);
    const doctorB = await consultInProgress(clinic, CLIENT_META);
    const secondOfA = await secondConsultOf(clinic, doctorA, CLIENT_META);
    const waitingA = [
      await waitingPatient(clinic, databases, doctorA.graph),
      await waitingPatient(clinic, databases, doctorA.graph),
    ];
    const waitingB = await waitingPatient(clinic, databases, doctorB.graph);

    const close = (consult: ConsultInProgress) =>
      closeEncounter(
        clinic.scope,
        consult.doctor,
        consult.graph.encounterId,
        {
          recordExpectedUpdatedAt: consult.recordUpdatedAt,
          encounterVersion: consult.encounterVersion,
          followUp: null,
          promotePrimaryCid: false,
          callNext: true,
        },
        CLIENT_META,
      );

    const [first, second, third] = await Promise.all([
      close(doctorA),
      close(secondOfA),
      close(doctorB),
    ]);

    const calledByA = [first.nextCalled?.encounterId, second.nextCalled?.encounterId].filter(
      (id) => id !== undefined,
    );
    expect(calledByA).toHaveLength(1);
    expect(waitingA).toContain(calledByA[0]);
    expect(third.nextCalled?.encounterId).toBe(waitingB);
  });

  it("calls nobody while the doctor already has a called patient, even when two closes queue at once (review I6)", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    const secondConsult = await secondConsultOf(clinic, consult, CLIENT_META);
    const waiting = [
      await waitingPatient(clinic, databases, consult.graph),
      await waitingPatient(clinic, databases, consult.graph),
    ];
    const close = (target: ConsultInProgress) =>
      closeEncounter(
        clinic.scope,
        target.doctor,
        target.graph.encounterId,
        {
          recordExpectedUpdatedAt: target.recordUpdatedAt,
          encounterVersion: target.encounterVersion,
          followUp: null,
          promotePrimaryCid: false,
          callNext: true,
        },
        CLIENT_META,
      ).then((result) => result.nextCalled?.encounterId ?? null);
    const racers: Promise<string | null>[] = [];

    await clinic.scope.run(async (tx) => {
      // Holds the doctor's call-next lock: both closes commit, then queue to call the next patient.
      await lockProfessionalQueue(tx, consult.graph.professionalId);
      const holder = await backendPid(tx);
      racers.push(close(consult), close(secondConsult));
      await waitUntilBlockedBehind(databases.owner, holder, 2);
    });

    const called = (await Promise.all(racers)).filter((id) => id !== null);
    expect(called).toHaveLength(1);
    expect(waiting).toContain(called[0]);
  });

  it("the reception hears the close over the queue channel (SSE) and finds the return suggestion then", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    const listener = new Client({ connectionString: inject("testDatabaseUrl") });
    await listener.connect();
    try {
      await listener.query(`LISTEN ${CLINIC_QUEUE_CHANNEL}`);
      const heard = new Promise<QueueEventPayload>((resolve) => {
        listener.on("notification", (message) => {
          const event = queueEventPayloadSchema.safeParse(JSON.parse(message.payload ?? "null"));
          if (
            event.success &&
            event.data.encounterId === consult.graph.encounterId &&
            event.data.status === "FINISHED"
          ) {
            resolve(event.data);
          }
        });
      });

      await closeEncounter(
        clinic.scope,
        consult.doctor,
        consult.graph.encounterId,
        {
          recordExpectedUpdatedAt: consult.recordUpdatedAt,
          encounterVersion: consult.encounterVersion,
          followUp: { days: 45 },
          promotePrimaryCid: false,
          callNext: false,
        },
        CLIENT_META,
      );

      const event = await heard;
      expect(event).toMatchObject({ type: "ENCOUNTER_UPDATED", clinicId: clinic.clinicId });
      expect(await suggestionsOf(consult.graph.encounterId)).toEqual([
        expect.objectContaining({ suggestedDays: 45 }),
      ]);
    } finally {
      await listener.end();
    }
  });
});
