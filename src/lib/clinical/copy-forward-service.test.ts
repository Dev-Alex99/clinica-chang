import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, cid10Codes, clinicalRecords } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ChartAccessReasonRequiredError } from "./chart-access";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalValidationError,
} from "./clinical-errors";
import { signClinicalRecord, updateClinicalRecord } from "./clinical-service";
import { getCopyForwardSource } from "./copy-forward-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-copy-forward",
};

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

interface SignedRecordOptions {
  readonly patientId: string;
  readonly signedAt: Date;
  readonly professionalId?: string;
  readonly specialtyId?: string;
  readonly status?: "DRAFT" | "SIGNED";
  readonly subjective?: string;
}

describe("copy-forward by section (spec 03, D7, ticket 11)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  /** A prontuário of clinic A on a new encounter: SIGNED (by default) at `signedAt`. */
  async function recordOf(
    clinic: TestClinic,
    clinicGraph: EncounterGraph,
    options: SignedRecordOptions,
  ): Promise<string> {
    const professionalId = options.professionalId ?? clinicGraph.professionalId;
    const specialtyId = options.specialtyId ?? clinicGraph.specialtyId;
    const encounterId = await clinic.fixtures.encounter({
      patientId: options.patientId,
      professionalId,
      specialtyId,
      roomId: clinicGraph.roomId,
    });
    const id = generateUuidV7();
    const signed = (options.status ?? "SIGNED") === "SIGNED";
    await clinic.scope.run((tx) =>
      tx.insert(clinicalRecords).values({
        id,
        encounterId,
        patientId: options.patientId,
        professionalId,
        specialtyId,
        subjective: options.subjective ?? "Dor lombar há três semanas.",
        objective: "Lasègue negativo.",
        assessment: "Lombalgia mecânica.",
        plan: "Fisioterapia e analgesia.",
        primaryCid10Code: "M54.5",
        vitalSigns: { systolicBp: 130, diastolicBp: 85 },
        schemaVersion: "general_medicine_v1",
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          vitals: { heartRate: 80 },
          physicalExam: "Coluna sem deformidades.",
          followUpDays: 30,
        },
        status: signed ? "SIGNED" : "DRAFT",
        signedAt: signed ? options.signedAt : null,
        contentHash: signed ? randomBytes(32).toString("hex") : null,
      }),
    );
    return id;
  }

  /** A DRAFT prontuário (Clínica Geral) of the graph's doctor for `patientId`, on a new encounter today. */
  async function draftFor(patientId: string): Promise<string> {
    const encounterId = await clinicA.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const id = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(clinicalRecords).values({
        id,
        encounterId,
        patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        schemaVersion: "general_medicine_v1",
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
      }),
    );
    return id;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graph = await clinicA.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    await databases.owner
      .insert(cid10Codes)
      .values([{ code: "M54.5", descriptionPt: "Dor lombar baixa", category: "M54" }])
      .onConflictDoNothing({ target: cid10Codes.code });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("returns null when the patient has no signed consultation", async () => {
    const source = await getCopyForwardSource(
      clinicA.scope,
      doctor,
      graph.clinicalRecordId,
      CLIENT_META,
    );
    expect(source).toBeNull();
  });

  it("returns the last signed medical consultation, a colleague's included, without vital signs", async () => {
    const colleague = await clinicA.fixtures.professional();
    const older = await recordOf(clinicA, graph, {
      patientId: graph.patientId,
      signedAt: new Date("2026-10-01T12:00:00Z"),
    });
    const latest = await recordOf(clinicA, graph, {
      patientId: graph.patientId,
      signedAt: new Date("2026-10-12T12:00:00Z"),
      professionalId: colleague.professionalId,
      subjective: "Retorno: melhora parcial.",
    });

    const source = await getCopyForwardSource(
      clinicA.scope,
      doctor,
      graph.clinicalRecordId,
      CLIENT_META,
    );

    expect(older).not.toBe(latest);
    expect(source?.sourceRecordId).toBe(latest);
    expect(source?.signedAt).toBe("2026-10-12T12:00:00.000Z");
    expect(source?.sections).toEqual({
      subjective: "Retorno: melhora parcial.",
      objective: "Lasègue negativo.",
      assessment: {
        text: "Lombalgia mecânica.",
        primaryCid10Code: "M54.5",
        secondaryCid10Codes: [],
      },
      plan: "Fisioterapia e analgesia.",
      physicalExam: "Coluna sem deformidades.",
    });
    expect(JSON.stringify(source)).not.toMatch(/systolicBp|heartRate|vitals/);

    const audits = await databases.owner
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, latest), eq(auditLogs.action, "CLINICAL_RECORD_VIEWED")));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.patientId).toBe(graph.patientId);
    expect(audits[0]?.metadata).toMatchObject({
      viewType: "copy-forward",
      accessBasis: "ASSIGNED_ENCOUNTER",
    });
  });

  it("prefers the encounter's specialty over a more recent consultation of another one", async () => {
    const patientId = await clinicA.fixtures.patient();
    const current = await recordOf(clinicA, graph, {
      patientId,
      signedAt: new Date(),
      status: "DRAFT",
    });
    const otherSpecialty = await clinicA.fixtures.specialty();
    const sameSpecialty = await recordOf(clinicA, graph, {
      patientId,
      signedAt: new Date("2026-09-01T12:00:00Z"),
    });
    const other = await recordOf(clinicA, graph, {
      patientId,
      signedAt: new Date("2026-11-01T12:00:00Z"),
      specialtyId: otherSpecialty,
    });

    const source = await getCopyForwardSource(clinicA.scope, doctor, current, CLIENT_META);
    expect(source?.sourceRecordId).toBe(sameSpecialty);
    expect(source?.sourceRecordId).not.toBe(other);
  });

  it("needs chart access: a doctor without an encounter today must state a reason (403)", async () => {
    const stranger = doctorActor(await clinicA.fixtures.professional());
    const error = await rejection(
      getCopyForwardSource(clinicA.scope, stranger, graph.clinicalRecordId, CLIENT_META),
    );
    expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
  });

  it("is 404 for a prontuário of another clinic", async () => {
    const error = await rejection(
      getCopyForwardSource(clinicB.scope, doctor, graph.clinicalRecordId, CLIENT_META),
    );
    expect(error).toBeInstanceOf(ClinicalRecordNotFoundError);
  });

  describe("provenance written by the autosave", () => {
    const copiedAt = "2026-12-10T13:00:00.000Z";
    let target: string;

    beforeAll(async () => {
      target = await draftFor(graph.patientId);
    });

    async function writeProvenance(
      sourceRecordId: string,
      key: "subjective" | "plan" | "triggers",
    ): Promise<unknown> {
      return rejection(
        updateClinicalRecord(clinicA.scope, doctor, target, {
          copyForward: { sourceRecordId, sections: [{ key, copiedAt, editedAfterCopy: false }] },
        }),
      );
    }

    it("rejects a source of another patient (422)", async () => {
      const otherPatient = await clinicA.fixtures.patient();
      const foreign = await recordOf(clinicA, graph, {
        patientId: otherPatient,
        signedAt: new Date(),
      });
      const error = await writeProvenance(foreign, "subjective");
      expect(error).toBeInstanceOf(ClinicalValidationError);
      expect(error).toMatchObject({
        statusCode: 422,
        userMessagePtBr: "O prontuário de origem é de outro paciente.",
      });
    });

    it("rejects a draft source (422)", async () => {
      const draft = await recordOf(clinicA, graph, {
        patientId: graph.patientId,
        signedAt: new Date(),
        status: "DRAFT",
      });
      const error = await writeProvenance(draft, "plan");
      expect(error).toBeInstanceOf(ClinicalValidationError);
      expect(error).toMatchObject({
        statusCode: 422,
        userMessagePtBr: "O prontuário de origem ainda não foi assinado.",
      });
    });

    it("rejects a source of another clinic as not found (404)", async () => {
      const graphB = await clinicB.fixtures.encounterGraph();
      const foreign = await recordOf(clinicB, graphB, {
        patientId: graphB.patientId,
        signedAt: new Date(),
      });
      const error = await writeProvenance(foreign, "plan");
      expect(error).toBeInstanceOf(ClinicalRecordNotFoundError);
      expect(error).toMatchObject({ statusCode: 404 });
    });

    it("rejects a section the encounter's form does not copy (422)", async () => {
      const source = await recordOf(clinicA, graph, {
        patientId: graph.patientId,
        signedAt: new Date("2026-01-01T12:00:00Z"),
      });
      const error = await writeProvenance(source, "triggers");
      expect(error).toBeInstanceOf(ClinicalValidationError);
      expect(error).toMatchObject({ statusCode: 422 });
    });

    it("stores the provenance, audits each new copy once, and freezes it with the signature", async () => {
      const patientId = await clinicA.fixtures.patient();
      const source = await recordOf(clinicA, graph, {
        patientId,
        signedAt: new Date("2026-10-12T12:00:00Z"),
      });
      const draftId = await draftFor(patientId);
      const provenance = {
        sourceRecordId: source,
        sections: [
          { key: "subjective" as const, copiedAt, editedAfterCopy: false },
          { key: "physicalExam" as const, copiedAt, editedAfterCopy: false },
        ],
      };

      const saved = await updateClinicalRecord(
        clinicA.scope,
        doctor,
        draftId,
        { subjective: "Dor lombar há três semanas.", copyForward: provenance },
        CLIENT_META,
      );
      expect(saved.copyForward).toEqual(provenance);
      // The next autosave only marks S as edited: nothing new was copied.
      await updateClinicalRecord(clinicA.scope, doctor, draftId, {
        subjective: "Dor lombar há três semanas, pior à noite.",
        copyForward: {
          sourceRecordId: source,
          sections: [
            { key: "subjective", copiedAt, editedAfterCopy: true },
            { key: "physicalExam", copiedAt, editedAfterCopy: false },
          ],
        },
      });

      const audits = await databases.owner
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceId, draftId),
            eq(auditLogs.action, "CLINICAL_RECORD_COPY_FORWARDED"),
          ),
        );
      expect(audits).toHaveLength(1);
      expect(audits[0]?.patientId).toBe(patientId);
      expect(audits[0]?.metadata).toEqual({
        sourceRecordId: source,
        sectionKeys: ["subjective", "physicalExam"],
      });

      const signed = await signClinicalRecord(clinicA.scope, doctor, draftId, CLIENT_META);
      expect(signed.copyForward).toMatchObject({ sourceRecordId: source });
      const error = await rejection(
        databases.owner.execute(
          sql`UPDATE clinical_records SET copy_forward = NULL WHERE id = ${draftId}`,
        ),
      );
      expect(error).toBeInstanceOf(Error);
      const [stored] = await databases.owner
        .select({ copyForward: clinicalRecords.copyForward })
        .from(clinicalRecords)
        .where(eq(clinicalRecords.id, draftId));
      expect(stored?.copyForward).toMatchObject({ sourceRecordId: source });
    });

    describe("concurrent autosaves (review I6)", () => {
      /** Holds the draft row, so every racer queues on it before any proceeds. */
      async function raceOnDraft(
        draftId: string,
        racers: ReadonlyArray<() => Promise<unknown>>,
      ): Promise<unknown[]> {
        const settled: Promise<unknown>[] = [];
        await clinicA.scope.run(async (tx) => {
          await tx
            .select({ id: clinicalRecords.id })
            .from(clinicalRecords)
            .where(eq(clinicalRecords.id, draftId))
            .for("update");
          const holder = await backendPid(tx);
          for (const [index, racer] of racers.entries()) {
            settled.push(rejection(racer()));
            await waitUntilBlockedBehind(databases.owner, holder, index + 1);
          }
        });
        return Promise.all(settled);
      }

      async function copySetup() {
        const patientId = await clinicA.fixtures.patient();
        const source = await recordOf(clinicA, graph, {
          patientId,
          signedAt: new Date("2026-10-12T12:00:00Z"),
        });
        const draftId = await draftFor(patientId);
        const save = () =>
          updateClinicalRecord(clinicA.scope, doctor, draftId, {
            subjective: "Dor lombar há três semanas.",
            copyForward: {
              sourceRecordId: source,
              sections: [{ key: "subjective", copiedAt, editedAfterCopy: false }],
            },
          });
        return { draftId, save };
      }

      it("audits a section copied by two simultaneous autosaves once", async () => {
        const { draftId, save } = await copySetup();

        expect(await raceOnDraft(draftId, [save, save])).toEqual([null, null]);

        const audits = await databases.owner
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.resourceId, draftId),
              eq(auditLogs.action, "CLINICAL_RECORD_COPY_FORWARDED"),
            ),
          );
        expect(audits).toHaveLength(1);
      });

      it("refuses with 409 an autosave racing the signature, leaving the signed record as signed", async () => {
        const { draftId, save } = await copySetup();

        const [signed, saved] = await raceOnDraft(draftId, [
          () => signClinicalRecord(clinicA.scope, doctor, draftId, CLIENT_META),
          save,
        ]);

        expect(signed).toBeNull();
        expect(saved).toBeInstanceOf(ClinicalRecordImmutableError);
        const [stored] = await databases.owner
          .select({ status: clinicalRecords.status, copyForward: clinicalRecords.copyForward })
          .from(clinicalRecords)
          .where(eq(clinicalRecords.id, draftId));
        expect(stored).toEqual({ status: "SIGNED", copyForward: null });
      });
    });
  });
});
