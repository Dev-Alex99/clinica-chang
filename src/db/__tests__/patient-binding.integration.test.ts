import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  attachments,
  clinicalRecordImages,
  examOrders,
  immunotherapyCourses,
  immunotherapyDoseReactions,
  immunotherapyDoses,
  observations,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";

const FOREIGN_KEY_VIOLATION = "23503";
const PERMISSION_DENIED = "42501";

function pgErrorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

async function rejectionCode(attempt: Promise<unknown>): Promise<string | undefined> {
  return attempt.then(
    () => undefined,
    (error: unknown) => pgErrorCode(error) ?? "not-a-database-error",
  );
}

/**
 * Review N2: a child row names the same patient as its parent, at the database. The services
 * always copy the parent's patient; these writes, as the app role, go around them.
 */
describe("child rows keep their parent's patient (spec 04 review N2)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let otherPatientId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    otherPatientId = await clinic.fixtures.patient();
  });

  afterAll(async () => {
    await databases.end();
  });

  it("refuses a lab value of another patient than its exam order's", async () => {
    const [order] = await clinic.scope.run((tx) =>
      tx
        .insert(examOrders)
        .values({
          patientId: graph.patientId,
          encounterId: graph.encounterId,
          requestedByProfessionalId: graph.professionalId,
          examName: "Hemograma completo",
        })
        .returning({ id: examOrders.id }),
    );
    const value = (patientId: string) =>
      clinic.scope.run((tx) =>
        tx.insert(observations).values({
          patientId,
          encounterId: graph.encounterId,
          examOrderId: order?.id,
          code: "HEART_RATE",
          value: 72,
          unit: "/min",
          measuredAt: new Date(),
          source: "EXAM_RESULT",
          recordedByUserId: graph.userId,
        }),
      );

    expect(await rejectionCode(value(otherPatientId))).toBe(FOREIGN_KEY_VIOLATION);
    expect(await rejectionCode(value(graph.patientId))).toBeUndefined();
  });

  it("refuses a dose of another patient than its course's, and a reaction of another than its dose's", async () => {
    const [course] = await clinic.scope.run((tx) =>
      tx
        .insert(immunotherapyCourses)
        .values({
          patientId: graph.patientId,
          allergens: "Dermatophagoides pteronyssinus",
          manufacturer: "IPI ASAC",
          lotNumber: "L1",
          concentration: "1:1000",
          phase: "INDUCTION",
          intervalDays: 7,
          startedByUserId: graph.userId,
        })
        .returning({ id: immunotherapyCourses.id }),
    );
    if (course === undefined) {
      throw new Error("course expected");
    }
    const administeredAt = new Date();
    const dose = (patientId: string, doseNumber: number) =>
      clinic.scope.run((tx) =>
        tx
          .insert(immunotherapyDoses)
          .values({
            courseId: course.id,
            patientId,
            encounterId: graph.encounterId,
            doseNumber,
            administeredAt,
            doseMl: 0.1,
            arm: "LEFT",
            lotNumber: "L1",
            concentration: "1:1000",
            phase: "INDUCTION",
            administeredByProfessionalId: graph.professionalId,
            recordedByUserId: graph.userId,
            observationEndsAt: new Date(administeredAt.getTime() + 30 * 60_000),
          })
          .returning({ id: immunotherapyDoses.id }),
      );

    expect(await rejectionCode(dose(otherPatientId, 1))).toBe(FOREIGN_KEY_VIOLATION);
    const [applied] = await dose(graph.patientId, 1);
    if (applied === undefined) {
      throw new Error("dose expected");
    }
    const reaction = (patientId: string) =>
      clinic.scope.run((tx) =>
        tx
          .insert(immunotherapyDoseReactions)
          .values({ doseId: applied.id, patientId, grade: "NONE", recordedByUserId: graph.userId }),
      );
    expect(await rejectionCode(reaction(otherPatientId))).toBe(FOREIGN_KEY_VIOLATION);
    expect(await rejectionCode(reaction(graph.patientId))).toBeUndefined();

    // The app role cannot move the course to another patient (column grants), nor its author.
    expect(
      await rejectionCode(
        clinic.scope.run((tx) =>
          tx
            .update(immunotherapyCourses)
            .set({ patientId: otherPatientId })
            .where(eq(immunotherapyCourses.id, course.id)),
        ),
      ),
    ).toBe(PERMISSION_DENIED);
    expect(
      await rejectionCode(
        clinic.scope.run((tx) =>
          tx
            .update(immunotherapyCourses)
            .set({ lotNumber: "L2" })
            .where(eq(immunotherapyCourses.id, course.id)),
        ),
      ),
    ).toBeUndefined();
  });

  it("refuses a report image of another patient than its record's or its file's", async () => {
    const attachmentOf = async (patientId: string): Promise<string> => {
      const id = generateUuidV7();
      await clinic.scope.run((tx) =>
        tx.insert(attachments).values({
          id,
          patientId,
          category: "ULTRASOUND_IMAGE",
          fileName: "corte.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 10,
          storageBucket: "test",
          storageKey: `${clinic.clinicId}/ultrasound_image/${id}-${randomBytes(4).toString("hex")}.jpg`,
          sha256Checksum: "0".repeat(64),
          uploadedBy: graph.userId,
        }),
      );
      return id;
    };
    const image = (patientId: string, attachmentId: string) =>
      clinic.scope.run((tx) =>
        tx.insert(clinicalRecordImages).values({
          clinicalRecordId: graph.clinicalRecordId,
          patientId,
          attachmentId,
          position: 1,
          addedByUserId: graph.userId,
        }),
      );

    expect(await rejectionCode(image(otherPatientId, await attachmentOf(otherPatientId)))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    expect(await rejectionCode(image(graph.patientId, await attachmentOf(otherPatientId)))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    expect(
      await rejectionCode(image(graph.patientId, await attachmentOf(graph.patientId))),
    ).toBeUndefined();
  });
});
