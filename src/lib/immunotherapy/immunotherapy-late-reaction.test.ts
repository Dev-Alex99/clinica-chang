import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockImmunotherapyCourse } from "@/db/row-locks";
import { auditLogs, encounters, immunotherapyDoseReactions } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { recordImmunotherapyDose, recordImmunotherapyReaction } from "./immunotherapy-dose-service";
import {
  ImmunotherapyLateReactionRecordedError,
  ImmunotherapyReactionNotRecordedError,
} from "./immunotherapy-errors";
import { listImmunotherapyCourses, startImmunotherapyCourse } from "./immunotherapy-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-immunotherapy-late-reaction",
};
const LATE_SYSTEMIC = {
  onset: "LATE",
  grade: "SYSTEMIC",
  detail: "Urticária generalizada 4 h após a aplicação",
} as const;

describe("a late reaction to an immunotherapy dose (ticket 21, A11)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  /** A course with one dose applied in a consultation in progress. */
  async function appliedDose(): Promise<{ readonly courseId: string; readonly doseId: string }> {
    const course = await startImmunotherapyCourse(
      clinic.scope,
      doctor,
      graph.patientId,
      {
        allergens: "Blomia tropicalis",
        manufacturer: "IPI ASAC",
        lotNumber: "L2026-12",
        concentration: "1:1000",
        phase: "INDUCTION",
        intervalDays: 7,
      },
      CLIENT_META,
    );
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    await databases.owner
      .update(encounters)
      .set({ status: "IN_PROGRESS", startedAt: new Date() })
      .where(eq(encounters.id, encounterId));
    const dose = await recordImmunotherapyDose(
      clinic.scope,
      doctor,
      course.id,
      { encounterId, doseMl: 0.1, arm: "RIGHT" },
      CLIENT_META,
    );
    return { courseId: course.id, doseId: dose.id };
  }

  function react(doseId: string, input: Parameters<typeof recordImmunotherapyReaction>[3]) {
    return recordImmunotherapyReaction(clinic.scope, doctor, doseId, input, CLIENT_META);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it('records a late systemic reaction after "Sem reação", keeping the immediate one, audited', async () => {
    const { courseId, doseId } = await appliedDose();
    await react(doseId, { grade: "NONE" });

    const view = await react(doseId, LATE_SYSTEMIC);

    expect(view.reaction).toMatchObject({ grade: "NONE", detail: null });
    expect(view.lateReaction).toMatchObject({ grade: "SYSTEMIC", detail: LATE_SYSTEMIC.detail });
    const { courses } = await listImmunotherapyCourses(
      clinic.scope,
      doctor,
      graph.patientId,
      CLIENT_META,
    );
    const listed = courses
      .find((course) => course.id === courseId)
      ?.doses.find((dose) => dose.id === doseId);
    expect(listed).toMatchObject({
      reaction: { grade: "NONE" },
      lateReaction: { grade: "SYSTEMIC" },
    });
    const actions = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(inArray(auditLogs.resourceId, [doseId]))
      .orderBy(auditLogs.createdAt);
    expect(actions.map((row) => row.action)).toEqual([
      "IMMUNOTHERAPY_DOSE_RECORDED",
      "IMMUNOTHERAPY_DOSE_REACTION_RECORDED",
      "IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED",
    ]);
  });

  it("records a late local reaction too, and a dose without one shows none", async () => {
    const { doseId } = await appliedDose();
    const immediate = await react(doseId, { grade: "NONE" });
    expect(immediate.lateReaction).toBeNull();

    const view = await react(doseId, {
      onset: "LATE",
      grade: "LOCAL",
      detail: "Edema de 6 cm no braço na manhã seguinte",
    });
    expect(view.lateReaction).toMatchObject({ grade: "LOCAL" });
  });

  it('refuses a late "Sem reação" (422), a late reaction before the immediate one (409) and a second late one (409)', async () => {
    const { doseId } = await appliedDose();

    await expect(react(doseId, { onset: "LATE", grade: "NONE" })).rejects.toMatchObject({
      name: "ZodError",
    });
    await expect(react(doseId, LATE_SYSTEMIC)).rejects.toBeInstanceOf(
      ImmunotherapyReactionNotRecordedError,
    );

    await react(doseId, { grade: "NONE" });
    await react(doseId, LATE_SYSTEMIC);
    await expect(
      react(doseId, { onset: "LATE", grade: "LOCAL", detail: "Outra" }),
    ).rejects.toBeInstanceOf(ImmunotherapyLateReactionRecordedError);
  });

  it("keeps the reaction rows append-only for the app role", async () => {
    const { doseId } = await appliedDose();
    await react(doseId, { grade: "NONE" });
    await react(doseId, LATE_SYSTEMIC);

    await expect(
      clinic.scope.run((tx) =>
        tx
          .update(immunotherapyDoseReactions)
          .set({ detail: "Editada" })
          .where(eq(immunotherapyDoseReactions.doseId, doseId)),
      ),
    ).rejects.toThrow();
  });

  describe("concurrency (CODING_STANDARDS §5.1.1)", () => {
    it("records one of two simultaneous late reactions and answers 409 to the other", async () => {
      const { courseId, doseId } = await appliedDose();
      await react(doseId, { grade: "NONE" });

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockImmunotherapyCourse(tx, courseId),
        racers: [() => react(doseId, LATE_SYSTEMIC), () => react(doseId, LATE_SYSTEMIC)],
      });

      expect(fulfilledValue(outcomes[0])).toMatchObject({ lateReaction: { grade: "SYSTEMIC" } });
      expect(rejectionReason(outcomes[1])).toBeInstanceOf(ImmunotherapyLateReactionRecordedError);
    });

    it("answers 409 to a late reaction racing a late reaction recorded first", async () => {
      const { courseId, doseId } = await appliedDose();
      await react(doseId, { grade: "NONE" });
      const immediate = await databases.owner
        .select({
          patientId: immunotherapyDoseReactions.patientId,
          recordedByUserId: immunotherapyDoseReactions.recordedByUserId,
        })
        .from(immunotherapyDoseReactions)
        .where(eq(immunotherapyDoseReactions.doseId, doseId));
      const [row] = immediate;

      const [racing] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: async (tx) => {
          await lockImmunotherapyCourse(tx, courseId);
          if (row !== undefined) {
            await tx.insert(immunotherapyDoseReactions).values({
              doseId,
              patientId: row.patientId,
              onset: "LATE",
              grade: "LOCAL",
              detail: "Registrada no outro computador",
              recordedByUserId: row.recordedByUserId,
            });
          }
        },
        racers: [() => react(doseId, LATE_SYSTEMIC)],
      });

      expect(rejectionReason(racing)).toBeInstanceOf(ImmunotherapyLateReactionRecordedError);
    });

    it("records a late reaction racing the immediate one, once the immediate one is in", async () => {
      const { courseId, doseId } = await appliedDose();

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockImmunotherapyCourse(tx, courseId),
        racers: [() => react(doseId, { grade: "NONE" }), () => react(doseId, LATE_SYSTEMIC)],
      });

      expect(fulfilledValue(outcomes[0])).toMatchObject({ reaction: { grade: "NONE" } });
      expect(fulfilledValue(outcomes[1])).toMatchObject({
        reaction: { grade: "NONE" },
        lateReaction: { grade: "SYSTEMIC" },
      });
    });
  });
});
