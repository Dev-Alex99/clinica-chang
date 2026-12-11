import { and, eq, inArray, sql } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockImmunotherapyCourse } from "@/db/row-locks";
import { auditLogs, encounters, immunotherapyCourses, immunotherapyDoses } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { recordImmunotherapyDose, recordImmunotherapyReaction } from "./immunotherapy-dose-service";
import {
  ImmunotherapyCourseClosedError,
  ImmunotherapyCourseNotFoundError,
  ImmunotherapyNotAvailableError,
  ImmunotherapyReactionRecordedError,
} from "./immunotherapy-errors";
import {
  getEncounterImmunotherapy,
  listOwnImmunotherapyObservations,
} from "./immunotherapy-observations-service";
import type { StartImmunotherapyCourseInput } from "./immunotherapy-schemas";
import {
  listImmunotherapyCourses,
  startImmunotherapyCourse,
  updateImmunotherapyCourse,
} from "./immunotherapy-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-immunotherapy",
};
const APPEND_ONLY_VIOLATION = "42501";

const COURSE_INPUT: StartImmunotherapyCourseInput = {
  allergens: "Dermatophagoides pteronyssinus",
  manufacturer: "IPI ASAC",
  lotNumber: "L2026-11",
  concentration: "1:1000",
  phase: "INDUCTION",
  scheduleDescription: "Semanal, aumentando 0,1 ml",
  intervalDays: 7,
};

function pgErrorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

describe("Immunotherapy courses and doses, applied by the doctor (spec 04, ticket 12)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let secretary: AuthActor;

  /** An encounter of the graph's patient with the graph's doctor, in consultation. */
  async function encounterInProgress(specialtyId = graph.specialtyId): Promise<string> {
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId,
      roomId: graph.roomId,
    });
    await databases.owner
      .update(encounters)
      .set({ status: "IN_PROGRESS", startedAt: new Date() })
      .where(eq(encounters.id, encounterId));
    return encounterId;
  }

  async function newCourse(): Promise<string> {
    const course = await startImmunotherapyCourse(
      clinic.scope,
      doctor,
      graph.patientId,
      COURSE_INPUT,
      CLIENT_META,
    );
    return course.id;
  }

  function dose(courseId: string, encounterId: string, doseMl = 0.1) {
    return recordImmunotherapyDose(
      clinic.scope,
      doctor,
      courseId,
      { encounterId, doseMl, arm: "LEFT" },
      CLIENT_META,
    );
  }

  async function auditActionsFor(resourceIds: readonly string[]): Promise<string[]> {
    const rows = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(inArray(auditLogs.resourceId, [...resourceIds]))
      .orderBy(auditLogs.createdAt);
    return rows.map((row) => row.action);
  }

  /** The reads that listed `courseId` (audited per patient, the course ids in the metadata). */
  async function viewsOf(courseId: string): Promise<number> {
    const rows = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "IMMUNOTHERAPY_COURSES_VIEWED"),
          sql`${auditLogs.metadata} -> 'courseIds' ? ${courseId}`,
        ),
      );
    return rows.length;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("starts a course, records a dose with its 30-minute observation, and lists both with the next date", async () => {
    const courseId = await newCourse();
    const encounterId = await encounterInProgress();
    const before = Date.now();

    const recorded = await dose(courseId, encounterId, 0.2);

    expect(recorded).toMatchObject({
      courseId,
      encounterId,
      doseNumber: 1,
      doseMl: 0.2,
      arm: "LEFT",
      lotNumber: "L2026-11",
      reaction: null,
    });
    const administeredAt = Date.parse(recorded.administeredAt);
    expect(administeredAt).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(recorded.observationEndsAt) - administeredAt).toBe(30 * 60_000);

    const { courses } = await listImmunotherapyCourses(
      clinic.scope,
      doctor,
      graph.patientId,
      CLIENT_META,
    );
    const course = courses.find((item) => item.id === courseId);
    expect(course).toMatchObject({
      status: "ACTIVE",
      phase: "INDUCTION",
      intervalDays: 7,
      allergens: COURSE_INPUT.allergens,
    });
    expect(course?.doses.map((item) => item.doseNumber)).toEqual([1]);
    expect(course?.nextDoseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await auditActionsFor([courseId, recorded.id])).toEqual([
      "IMMUNOTHERAPY_COURSE_STARTED",
      "IMMUNOTHERAPY_DOSE_RECORDED",
    ]);
    expect(await viewsOf(courseId)).toBe(1);
  });

  it("refuses the secretary (403) and another clinic's patient or course (404)", async () => {
    const courseId = await newCourse();

    await expect(
      listImmunotherapyCourses(clinic.scope, secretary, graph.patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      startImmunotherapyCourse(clinic.scope, secretary, graph.patientId, COURSE_INPUT, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      recordImmunotherapyDose(
        clinic.scope,
        secretary,
        courseId,
        { encounterId: graph.encounterId, doseMl: 0.1, arm: "LEFT" },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      listImmunotherapyCourses(otherClinic.scope, doctor, graph.patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      recordImmunotherapyDose(
        otherClinic.scope,
        doctor,
        courseId,
        { encounterId: graph.encounterId, doseMl: 0.1, arm: "LEFT" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ImmunotherapyCourseNotFoundError);
  });

  it("answers 409 for a dose in a COMPLETED course and keeps the closed course unchanged", async () => {
    const courseId = await newCourse();
    const encounterId = await encounterInProgress();
    const started = await listImmunotherapyCourses(
      clinic.scope,
      doctor,
      graph.patientId,
      CLIENT_META,
    );
    const updatedAt = started.courses.find((item) => item.id === courseId)?.updatedAt ?? "";

    const completed = await updateImmunotherapyCourse(
      clinic.scope,
      doctor,
      courseId,
      { expectedUpdatedAt: updatedAt, status: "COMPLETED" },
      CLIENT_META,
    );
    expect(completed.status).toBe("COMPLETED");

    await expect(dose(courseId, encounterId)).rejects.toBeInstanceOf(
      ImmunotherapyCourseClosedError,
    );
    await expect(
      updateImmunotherapyCourse(
        clinic.scope,
        doctor,
        courseId,
        { expectedUpdatedAt: completed.updatedAt, status: "ACTIVE" },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await auditActionsFor([courseId])).toEqual([
      "IMMUNOTHERAPY_COURSE_STARTED",
      "IMMUNOTHERAPY_COURSE_UPDATED",
    ]);
  });

  it("answers 409 to a course update based on a stale version", async () => {
    const courseId = await newCourse();
    const stale = new Date(0).toISOString();

    await expect(
      updateImmunotherapyCourse(
        clinic.scope,
        doctor,
        courseId,
        { expectedUpdatedAt: stale, phase: "MAINTENANCE", intervalDays: 30 },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("refuses a dose in a Psychology encounter with 422", async () => {
    const courseId = await newCourse();
    const psychologySpecialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const encounterId = await encounterInProgress(psychologySpecialtyId);

    await expect(dose(courseId, encounterId)).rejects.toBeInstanceOf(
      ImmunotherapyNotAvailableError,
    );
  });

  it("checks chart access before saying an encounter is Psychology (review N14)", async () => {
    const psychologySpecialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const psychologist = await clinic.fixtures.professional({ councilType: "CRP" });
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: psychologist.professionalId,
      specialtyId: psychologySpecialtyId,
      roomId: graph.roomId,
    });

    const refusal = getEncounterImmunotherapy(clinic.scope, doctor, encounterId, CLIENT_META);
    await expect(refusal).rejects.not.toBeInstanceOf(ImmunotherapyNotAvailableError);
    await expect(refusal).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses a dose outside a consultation in progress", async () => {
    const courseId = await newCourse();
    const waitingEncounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });

    await expect(dose(courseId, waitingEncounterId)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("records the reaction as an event row: NONE with one click, LOCAL with its detail, never twice", async () => {
    const courseId = await newCourse();
    const encounterId = await encounterInProgress();
    const first = await dose(courseId, encounterId);
    const second = await dose(courseId, encounterId);

    await expect(
      recordImmunotherapyReaction(clinic.scope, doctor, second.id, { grade: "LOCAL" }, CLIENT_META),
    ).rejects.toMatchObject({ name: "ZodError" });

    const none = await recordImmunotherapyReaction(
      clinic.scope,
      doctor,
      first.id,
      { grade: "NONE" },
      CLIENT_META,
    );
    const local = await recordImmunotherapyReaction(
      clinic.scope,
      doctor,
      second.id,
      { grade: "LOCAL", detail: "Pápula de 4 cm no local da aplicação" },
      CLIENT_META,
    );

    expect(none).toMatchObject({ id: first.id, reaction: { grade: "NONE", detail: null } });
    expect(local.reaction).toMatchObject({
      grade: "LOCAL",
      detail: "Pápula de 4 cm no local da aplicação",
    });
    await expect(
      recordImmunotherapyReaction(
        clinic.scope,
        doctor,
        first.id,
        { grade: "SYSTEMIC", detail: "Urticária" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ImmunotherapyReactionRecordedError);
    expect(await auditActionsFor([first.id])).toEqual([
      "IMMUNOTHERAPY_DOSE_RECORDED",
      "IMMUNOTHERAPY_DOSE_REACTION_RECORDED",
    ]);
  });

  it("keeps the doses append-only for the app role", async () => {
    const courseId = await newCourse();
    const recorded = await dose(courseId, await encounterInProgress());

    const failure = await clinic.scope
      .run((tx) =>
        tx
          .update(immunotherapyDoses)
          .set({ doseMl: 0.5 })
          .where(eq(immunotherapyDoses.id, recorded.id)),
      )
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(pgErrorCode(failure)).toBe(APPEND_ONLY_VIOLATION);
  });

  it("keeps the doctor's observation listed until the reaction is recorded, whichever patient comes next", async () => {
    const courseId = await newCourse();
    const encounterId = await encounterInProgress();
    const recorded = await dose(courseId, encounterId);

    const pending = await listOwnImmunotherapyObservations(clinic.scope, doctor);
    expect(pending.find((item) => item.doseId === recorded.id)).toMatchObject({
      patientId: graph.patientId,
      encounterId,
      observationEndsAt: recorded.observationEndsAt,
    });
    expect(
      (await getEncounterImmunotherapy(clinic.scope, doctor, encounterId, CLIENT_META))
        .pendingReactions,
    ).toEqual([{ doseId: recorded.id, observationEndsAt: recorded.observationEndsAt }]);

    await recordImmunotherapyReaction(
      clinic.scope,
      doctor,
      recorded.id,
      { grade: "NONE" },
      CLIENT_META,
    );

    expect(
      (await listOwnImmunotherapyObservations(clinic.scope, doctor)).some(
        (item) => item.doseId === recorded.id,
      ),
    ).toBe(false);
    const after = await getEncounterImmunotherapy(clinic.scope, doctor, encounterId, CLIENT_META);
    expect(after.pendingReactions).toEqual([]);
    expect(after.nextDoseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("proposes nothing for an encounter without immunotherapy", async () => {
    const encounterId = await encounterInProgress();

    expect(await getEncounterImmunotherapy(clinic.scope, doctor, encounterId, CLIENT_META)).toEqual(
      {
        pendingReactions: [],
        nextDoseDate: null,
      },
    );
  });

  it("refuses the secretary the observation list", async () => {
    await expect(listOwnImmunotherapyObservations(clinic.scope, secretary)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  describe("concurrency (CODING_STANDARDS §5.1.1)", () => {
    // Only the course is held: each racer gets past its own encounter lock and queues on the
    // course lock, so these fail if the dose path read the course without locking it.
    it("numbers two simultaneous applications in the same course, from two encounters, 1 and 2", async () => {
      const courseId = await newCourse();
      const firstEncounterId = await encounterInProgress();
      const secondEncounterId = await encounterInProgress();

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockImmunotherapyCourse(tx, courseId),
        racers: [() => dose(courseId, firstEncounterId), () => dose(courseId, secondEncounterId)],
      });

      expect(outcomes.map((outcome) => fulfilledValue(outcome))).toEqual([
        expect.objectContaining({ doseNumber: 1, encounterId: firstEncounterId }),
        expect.objectContaining({ doseNumber: 2, encounterId: secondEncounterId }),
      ]);
    });

    it("refuses with 409 an application racing the course's completion", async () => {
      const courseId = await newCourse();
      const encounterId = await encounterInProgress();

      const [racing] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: async (tx) => {
          await lockImmunotherapyCourse(tx, courseId);
          await tx
            .update(immunotherapyCourses)
            .set({ status: "COMPLETED" })
            .where(eq(immunotherapyCourses.id, courseId));
        },
        racers: [() => dose(courseId, encounterId)],
      });

      expect(rejectionReason(racing)).toBeInstanceOf(ImmunotherapyCourseClosedError);
    });

    it("records an application racing a lot change with the new lot", async () => {
      const courseId = await newCourse();
      const encounterId = await encounterInProgress();

      const [racing] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: async (tx) => {
          await lockImmunotherapyCourse(tx, courseId);
          await tx
            .update(immunotherapyCourses)
            .set({ lotNumber: "L2027-01" })
            .where(eq(immunotherapyCourses.id, courseId));
        },
        racers: [() => dose(courseId, encounterId)],
      });

      expect(fulfilledValue(racing)).toMatchObject({ lotNumber: "L2027-01" });
    });

    it("refuses with 409 a course update racing another update", async () => {
      const courseId = await newCourse();
      const { courses } = await listImmunotherapyCourses(
        clinic.scope,
        doctor,
        graph.patientId,
        CLIENT_META,
      );
      const expectedUpdatedAt = courses.find((item) => item.id === courseId)?.updatedAt ?? "";

      const [racing] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: async (tx) => {
          await lockImmunotherapyCourse(tx, courseId);
          await tx
            .update(immunotherapyCourses)
            .set({ status: "PAUSED", updatedAt: new Date() })
            .where(eq(immunotherapyCourses.id, courseId));
        },
        racers: [
          () =>
            updateImmunotherapyCourse(
              clinic.scope,
              doctor,
              courseId,
              { expectedUpdatedAt, lotNumber: "L2027-01" },
              CLIENT_META,
            ),
        ],
      });

      expect(rejectionReason(racing)).toMatchObject({ statusCode: 409 });
    });

    it("records one of two simultaneous reactions to a dose and answers 409 to the other", async () => {
      const courseId = await newCourse();
      const recorded = await dose(courseId, await encounterInProgress());

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockImmunotherapyCourse(tx, courseId),
        racers: [
          () =>
            recordImmunotherapyReaction(
              clinic.scope,
              doctor,
              recorded.id,
              { grade: "NONE" },
              CLIENT_META,
            ),
          () =>
            recordImmunotherapyReaction(
              clinic.scope,
              doctor,
              recorded.id,
              { grade: "NONE" },
              CLIENT_META,
            ),
        ],
      });

      expect(fulfilledValue(outcomes[0])).toMatchObject({ reaction: { grade: "NONE" } });
      expect(rejectionReason(outcomes[1])).toBeInstanceOf(ImmunotherapyReactionRecordedError);
    });

    it("starts two simultaneous courses for the patient as two courses", async () => {
      const [first, second] = await Promise.all([newCourse(), newCourse()]);

      expect(first).not.toBe(second);
      const rows = await databases.owner
        .select({ id: immunotherapyCourses.id })
        .from(immunotherapyCourses)
        .where(
          and(
            eq(immunotherapyCourses.patientId, graph.patientId),
            inArray(immunotherapyCourses.id, [first, second]),
          ),
        );
      expect(rows).toHaveLength(2);
    });
  });
});
