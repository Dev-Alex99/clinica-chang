import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockEncounter, lockPatient } from "@/db/row-locks";
import { clinicalRecords, encounters, observations, patients, specialties } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { grantTestChartAccess } from "@/test/chart-access";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { generateUuidV7 } from "@/db/uuid";
import {
  createClinicalRecord,
  getClinicalRecordById,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import type { CreateClinicalRecordInput } from "./clinical-schemas";
import type { FormValues } from "./forms/form-definition";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-pediatrics-form",
};

const BIRTH_HISTORY: FormValues = {
  birthWeight: 3100,
  gestationalAgeWeeks: 39,
  gestationalAgeDays: 2,
  apgar1: 8,
  apgar5: 9,
  deliveryType: "CESAREAN",
};

/** `YYYY-MM-DD` of `days` days before today (UTC). */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

describe("Pediatria v2 (spec 04, ticket 09; T-PED-3)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  async function newPatient(birthDate: string): Promise<string> {
    const patientId = await clinic.fixtures.patient();
    await databases.owner
      .update(patients)
      .set({ birthDate, biologicalSex: "MALE" })
      .where(eq(patients.id, patientId));
    return patientId;
  }

  async function newRecord(
    patientId: string,
    values: FormValues,
    vitalSigns?: CreateClinicalRecordInput["vitalSigns"],
  ) {
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    return createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId,
        ...(vitalSigns === undefined ? {} : { vitalSigns }),
        specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 2, values },
      },
      CLIENT_META,
    );
  }

  async function codesOf(clinicalRecordId: string): Promise<string[]> {
    const rows = await databases.owner
      .select({ code: observations.code })
      .from(observations)
      .where(eq(observations.clinicalRecordId, clinicalRecordId))
      .orderBy(asc(observations.code));
    return rows.map((row) => row.code);
  }

  async function birthWeightsOf(patientId: string): Promise<number[]> {
    const rows = await databases.owner
      .select({ value: observations.value })
      .from(observations)
      .where(and(eq(observations.patientId, patientId), eq(observations.code, "BIRTH_WEIGHT")))
      .orderBy(asc(observations.createdAt));
    return rows.map((row) => row.value ?? Number.NaN);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    await databases.owner
      .update(specialties)
      .set({ payloadSchemaKey: "pediatrics_v1" })
      .where(eq(specialties.id, graph.specialtyId));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("writes the anthropometric observations and no row for a preloaded birth history left unchanged", async () => {
    const patientId = await newPatient(daysAgo(200));
    const first = await newRecord(
      patientId,
      { ...BIRTH_HISTORY, lengthPosition: "RECUMBENT", vaccinationUpToDate: "YES" },
      { weightKg: 7.2, heightCm: 66, headCircumferenceCm: 43 },
    );
    await signClinicalRecord(clinic.scope, doctor, first.id, CLIENT_META);
    expect(await codesOf(first.id)).toEqual([
      "APGAR_1_MIN",
      "APGAR_5_MIN",
      "BIRTH_DELIVERY_TYPE",
      "BIRTH_GESTATIONAL_AGE_DAYS",
      "BIRTH_GESTATIONAL_AGE_WEEKS",
      "BIRTH_WEIGHT",
      "HEAD_CIRCUMFERENCE",
      "HEIGHT",
      "WEIGHT",
    ]);

    const second = await newRecord(patientId, {}, { weightKg: 7.6, heightCm: 67.5 });
    expect(second.specialtyPayload).toEqual({
      specialty: "PEDIATRIA",
      schemaVersion: 2,
      values: BIRTH_HISTORY,
    });
    await signClinicalRecord(clinic.scope, doctor, second.id, CLIENT_META);
    expect(await codesOf(second.id)).toEqual(["HEIGHT", "WEIGHT"]);

    const third = await newRecord(patientId, { birthWeight: 3150 });
    await signClinicalRecord(clinic.scope, doctor, third.id, CLIENT_META);
    expect(await codesOf(third.id)).toEqual(["BIRTH_WEIGHT"]);
    expect(await birthWeightsOf(patientId)).toEqual([3100, 3150]);
  });

  it("refuses the head circumference and the fields of other ages after the second birthday", async () => {
    const toddler = await newPatient(daysAgo(700));
    const underTwo = await newRecord(
      toddler,
      { milestones15to18m: ["usesSpoon"], milestones18to24m: ["kicksBall"] },
      { headCircumferenceCm: 47 },
    );
    await signClinicalRecord(clinic.scope, doctor, underTwo.id, CLIENT_META);
    expect(await codesOf(underTwo.id)).toEqual(["HEAD_CIRCUMFERENCE"]);

    const child = await newPatient(daysAgo(3 * 365));
    const withHead = await newRecord(child, {}, { weightKg: 14, headCircumferenceCm: 49 });
    await expect(
      signClinicalRecord(clinic.scope, doctor, withHead.id, CLIENT_META),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Perímetro cefálico só é registrado até os 2 anos de idade.",
    });
    expect(await codesOf(withHead.id)).toEqual([]);

    await expect(newRecord(child, { milestones15to18m: ["usesSpoon"] })).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Campo não se aplica a este paciente. (campo: milestones15to18m)",
    });
    const older = await newPatient(daysAgo(6 * 365));
    await expect(newRecord(older, { lengthPosition: "STANDING" })).rejects.toMatchObject({
      statusCode: 422,
    });
  });

  it("writes the birth history once when two prontuários of the patient are signed together", async () => {
    const patientId = await newPatient(daysAgo(90));
    const [a, b] = [
      await newRecord(patientId, { birthWeight: 2500 }),
      await newRecord(patientId, { birthWeight: 2500 }),
    ];

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockPatient(tx, patientId),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, a.id, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, b.id, CLIENT_META),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({ status: "SIGNED" });
    expect(fulfilledValue(second)).toMatchObject({ status: "SIGNED" });
    expect(await birthWeightsOf(patientId)).toEqual([2500]);
  });

  it("signs a Pediatria prontuário once when two signatures race: the other is a 409", async () => {
    const patientId = await newPatient(daysAgo(120));
    const record = await newRecord(patientId, { birthWeight: 3300 }, { weightKg: 6 });

    // Both signatures queue on the encounter lock the sign path takes first (review N9).
    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockEncounter(tx, record.encounterId),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
      ],
    });

    const rejected = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejectionReason(rejected[0])).toMatchObject({ statusCode: 409 });
    expect(await codesOf(record.id)).toEqual(["BIRTH_WEIGHT", "WEIGHT"]);
  });

  it("signs a head circumference measured before the second birthday, though signed after it (review N25)", async () => {
    // Second birthday a few days ago; the encounter checked in twenty days ago.
    const patientId = await newPatient(daysAgo(735));
    const record = await newRecord(patientId, {}, { headCircumferenceCm: 48 });
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date(Date.now() - 20 * 86_400_000) })
      .where(eq(encounters.id, record.encounterId));
    await grantTestChartAccess(clinic.scope, doctor, patientId);

    await expect(
      signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
    ).resolves.toMatchObject({ status: "SIGNED" });
    expect(await codesOf(record.id)).toEqual(["HEAD_CIRCUMFERENCE"]);
  });
  it("still saves and signs a Pediatria v1 draft with its own milestones, and refuses a new v1 prontuário", async () => {
    const patientId = await newPatient(daysAgo(700));
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const id = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(clinicalRecords).values({
        id,
        encounterId,
        patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        schemaVersion: "pediatrics_v1",
        specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 1, values: {} },
      }),
    );
    const v1Values = { milestones18to24m: ["usesSpoon", "tower2Cubes"] };
    await updateClinicalRecord(
      clinic.scope,
      doctor,
      id,
      { specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 1, values: v1Values } },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, id, CLIENT_META);
    const signed = await getClinicalRecordById(clinic.scope, doctor, id, CLIENT_META);
    expect(signed).toMatchObject({
      status: "SIGNED",
      schemaVersion: "pediatrics_v1",
      specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 1, values: v1Values },
    });

    const encounterV1 = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    await expect(
      createClinicalRecord(
        clinic.scope,
        doctor,
        {
          encounterId: encounterV1,
          specialtyPayload: { specialty: "PEDIATRIA", schemaVersion: 1, values: {} },
        },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "SPECIALTY_FORM_VERSION_MISMATCH" });
  });
});
