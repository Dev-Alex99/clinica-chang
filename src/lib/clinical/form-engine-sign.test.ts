import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { lockPatient } from "@/db/row-locks";
import { clinicalRecords, observationCodes, observations } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { openPatientChart } from "./chart-access";
import {
  ClinicalValidationError,
  createClinicalRecord,
  getClinicalRecordById,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import { writeObservationProjections } from "./consultation-observations-service";
import type { FormDefinition, FormValues } from "./forms/form-definition";
import { formHistoryPrefill } from "./forms/form-history-service";
import { formObservations } from "./forms/form-observations";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-form-engine",
};

describe("Clínica Geral v2 on the form engine, and HISTORY fields (spec 04, ticket 07)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  /** A HISTORY code that exists only in the test database, and a form that cites it. */
  let historyCode: string;
  let historyForm: FormDefinition;

  async function newEncounter(): Promise<string> {
    return clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
  }

  async function newDraft(): Promise<string> {
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId: await newEncounter(),
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    return record.id;
  }

  /** A Clínica Geral v1 draft saved before spec 04: no new record is created in v1. */
  async function legacyDraft(): Promise<string> {
    const encounterId = await newEncounter();
    const id = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(clinicalRecords).values({
        id,
        encounterId,
        patientId: graph.patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        schemaVersion: "general_medicine_v1",
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1, followUpDays: 7 },
      }),
    );
    return id;
  }

  async function observationsOf(clinicalRecordId: string) {
    return databases.owner
      .select({
        code: observations.code,
        value: observations.value,
        unit: observations.unit,
        effectiveDatePrecision: observations.effectiveDatePrecision,
      })
      .from(observations)
      .where(eq(observations.clinicalRecordId, clinicalRecordId))
      .orderBy(asc(observations.code));
  }

  async function historyRowsOfPatient(): Promise<number[]> {
    const rows = await databases.owner
      .select({ value: observations.value })
      .from(observations)
      .where(and(eq(observations.patientId, graph.patientId), eq(observations.code, historyCode)))
      .orderBy(asc(observations.createdAt));
    return rows.map((row) => row.value ?? Number.NaN);
  }

  /** What signing a prontuário of `historyForm` with these values writes, in its own transaction. */
  async function signHistory(recordId: string, values: FormValues) {
    return clinic.scope.run(async (tx) => {
      const chart = await openPatientChart(tx, doctor, graph.patientId);
      const [record] = await tx
        .select()
        .from(clinicalRecords)
        .where(eq(clinicalRecords.id, recordId));
      if (record === undefined) throw new Error("record not found");
      return writeObservationProjections(
        tx,
        chart,
        record,
        formObservations(historyForm, values),
        doctor.userId,
        new Date(),
      );
    });
  }

  async function prefill(): Promise<FormValues> {
    return clinic.scope
      .run(async (tx) =>
        formHistoryPrefill(tx, await openPatientChart(tx, doctor, graph.patientId), historyForm),
      )
      .then((prefilled) => prefilled.values);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    historyCode = `TEST_BIRTH_WEIGHT_${randomBytes(4).toString("hex").toUpperCase()}`;
    await databases.owner.insert(observationCodes).values({
      code: historyCode,
      loinc: null,
      displayPt: "Peso ao nascer (teste)",
      category: "HISTORY",
      valueType: "QUANTITY",
      ucum: "g",
      decimals: 0,
      minPlausible: 200,
      maxPlausible: 7000,
      answers: null,
    });
    historyForm = {
      key: "CLINICA_GERAL",
      version: 99,
      sections: [
        {
          id: "birth",
          titlePt: "Nascimento",
          fields: [
            {
              kind: "quantity",
              id: "birthWeight",
              labelPt: "Peso ao nascer",
              observationCode: historyCode,
            },
          ],
        },
      ],
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates, saves and signs a v2 prontuário: the payload keeps its version and the vital signs become observations", async () => {
    const created = await createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId: await newEncounter(),
        vitalSigns: { weightKg: 70.5, heartRate: 72 },
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 2,
          values: { followUpDays: 30 },
        },
      },
      CLIENT_META,
    );
    await updateClinicalRecord(
      clinic.scope,
      doctor,
      created.id,
      {
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 2,
          values: { followUpDays: 15, physicalExam: "  ACV: RCR 2T, BNF.  " },
        },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, created.id, CLIENT_META);

    const signed = await getClinicalRecordById(clinic.scope, doctor, created.id, CLIENT_META);
    expect(signed.status).toBe("SIGNED");
    expect(signed.specialtyPayload).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: { followUpDays: 15, physicalExam: "ACV: RCR 2T, BNF." },
    });
    const [stored] = await databases.owner
      .select({ schemaVersion: clinicalRecords.schemaVersion })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, created.id));
    expect(stored?.schemaVersion).toBe("general_medicine_v2");
    expect(await observationsOf(created.id)).toEqual([
      { code: "HEART_RATE", value: 72, unit: "/min", effectiveDatePrecision: "INSTANT" },
      { code: "WEIGHT", value: 70.5, unit: "kg", effectiveDatePrecision: "INSTANT" },
    ]);
  });

  it("refuses the legacy `vitals` in a v2 payload, and a field Clínica Geral v2 does not have", async () => {
    const encounterId = await newEncounter();
    for (const values of [{ vitals: { heartRate: 72 } }, { followUpDays: 30, bmi: 22 }]) {
      await expect(
        createClinicalRecord(
          clinic.scope,
          doctor,
          {
            encounterId,
            specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values },
          },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("refuses to create a record in an older form version (422, review I12)", async () => {
    const encounterId = await newEncounter();
    const refused = await createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId,
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          vitals: { heartRate: 72 },
        },
      },
      CLIENT_META,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ClinicalValidationError);
    expect(refused).toMatchObject({ statusCode: 422, code: "SPECIALTY_FORM_VERSION_MISMATCH" });
    const stored = await databases.owner
      .select({ id: clinicalRecords.id })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.encounterId, encounterId));
    expect(stored).toEqual([]);
  });

  it("refuses a draft update that switches the payload version, either way (422, review I12)", async () => {
    const v2 = await newDraft();
    const v1 = await legacyDraft();
    const attempts = [
      { id: v2, payload: { specialty: "CLINICA_GERAL", schemaVersion: 1, followUpDays: 7 } },
      {
        id: v1,
        payload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: { followUpDays: 7 } },
      },
    ] as const;
    for (const { id, payload } of attempts) {
      const refused = await updateClinicalRecord(
        clinic.scope,
        doctor,
        id,
        { specialtyPayload: payload },
        CLIENT_META,
      ).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refused).toMatchObject({ statusCode: 422, code: "SPECIALTY_FORM_VERSION_MISMATCH" });
    }
    const stored = await databases.owner
      .select({ id: clinicalRecords.id, schemaVersion: clinicalRecords.schemaVersion })
      .from(clinicalRecords)
      .where(inArray(clinicalRecords.id, [v1, v2]));
    expect(new Map(stored.map((row) => [row.id, row.schemaVersion]))).toEqual(
      new Map([
        [v2, "general_medicine_v2"],
        [v1, "general_medicine_v1"],
      ]),
    );
  });

  it("still opens, saves (in v1, review I12) and signs a Clínica Geral v1 draft with its own version", async () => {
    const created = { id: await legacyDraft() };
    await updateClinicalRecord(
      clinic.scope,
      doctor,
      created.id,
      {
        specialtyPayload: {
          specialty: "CLINICA_GERAL",
          schemaVersion: 1,
          physicalExam: "Sem alterações.",
          followUpDays: 7,
        },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, created.id, CLIENT_META);

    const signed = await getClinicalRecordById(clinic.scope, doctor, created.id, CLIENT_META);
    expect(signed.specialtyPayload).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      physicalExam: "Sem alterações.",
      followUpDays: 7,
    });
  });

  it("preloads a HISTORY field from the patient's current value and writes a row only when it changed", async () => {
    const first = await newDraft();
    expect(await prefill()).toEqual({});

    expect(await signHistory(first, { birthWeight: 3200 })).toEqual({
      observations: 1,
      vitalSigns: 0,
    });
    expect(await observationsOf(first)).toEqual([
      { code: historyCode, value: 3200, unit: "g", effectiveDatePrecision: "DAY" },
    ]);

    const second = await newDraft();
    const preloaded = await prefill();
    expect(preloaded).toEqual({ birthWeight: 3200 });
    expect(await signHistory(second, preloaded)).toEqual({ observations: 0, vitalSigns: 0 });
    expect(await observationsOf(second)).toEqual([]);

    const third = await newDraft();
    expect(await signHistory(third, { birthWeight: 3250 })).toEqual({
      observations: 1,
      vitalSigns: 0,
    });
    expect(await prefill()).toEqual({ birthWeight: 3250 });
    expect(await historyRowsOfPatient()).toEqual([3200, 3250]);
  });

  // The projection writer is raced directly because `historyForm` is a synthetic form the registry
  // does not know; the full sign path is raced on real HISTORY forms in the Gineco and Pediatria
  // sign tests (review N8).
  it("writes one row when two prontuários of the patient sign the same changed history together", async () => {
    const [a, b] = [await newDraft(), await newDraft()];
    const before = (await historyRowsOfPatient()).length;

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockPatient(tx, graph.patientId),
      racers: [
        () => signHistory(a, { birthWeight: 3400 }),
        () => signHistory(b, { birthWeight: 3400 }),
      ],
    });

    expect([fulfilledValue(first), fulfilledValue(second)]).toEqual(
      expect.arrayContaining([
        { observations: 1, vitalSigns: 0 },
        { observations: 0, vitalSigns: 0 },
      ]),
    );
    expect((await historyRowsOfPatient()).slice(before)).toEqual([3400]);
  });
});
