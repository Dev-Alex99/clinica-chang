import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockPatient } from "@/db/row-locks";
import type { TenantTx } from "@/db/tenant-scope";
import { clinicalRecords, observations, patients, specialties } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { inScope, raceBehindLock } from "@/test/concurrency";
import type { RaceOutcome } from "@/test/concurrency";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import type { SpecialtyPayload } from "./clinical-schemas";
import {
  ClinicalRecordImmutableError,
  ClinicalValidationError,
  createClinicalRecord,
  getClinicalRecordById,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import type { FormValues } from "./forms/form-definition";
import { isFormEnginePayload } from "./versioned-payload";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-gynecology-form",
};

function gynecologyPayload(values: FormValues): SpecialtyPayload {
  return { specialty: "GINECOLOGIA_OBSTETRICIA", schemaVersion: 1, values };
}

/** Each outcome is a success or a 409, never anything else. */
function expectSuccessOr409(outcomes: readonly RaceOutcome[]): void {
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      expect(outcome.reason).toBeInstanceOf(ClinicalRecordImmutableError);
    }
  }
}

describe("Ginecologia/Obstetrícia form (spec 04, ticket 10)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  async function newEncounter(patientId = graph.patientId): Promise<string> {
    return clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
  }

  async function newDraft(values: FormValues = {}): Promise<string> {
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId: await newEncounter(), specialtyPayload: gynecologyPayload(values) },
      CLIENT_META,
    );
    return record.id;
  }

  async function historyRowsOf(clinicalRecordId: string) {
    return databases.owner
      .select({
        code: observations.code,
        value: observations.value,
        valueCode: observations.valueCode,
        valueDate: observations.valueDate,
        effectiveDatePrecision: observations.effectiveDatePrecision,
      })
      .from(observations)
      .where(eq(observations.clinicalRecordId, clinicalRecordId))
      .orderBy(asc(observations.code));
  }

  async function patientRowsOf(code: string): Promise<number> {
    const rows = await databases.owner
      .select({ id: observations.id })
      .from(observations)
      .where(and(eq(observations.patientId, graph.patientId), eq(observations.code, code)));
    return rows.length;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    await clinic.scope.run((tx) =>
      tx
        .update(specialties)
        .set({ payloadSchemaKey: "gynecology_obstetrics_v1" })
        .where(eq(specialties.id, graph.specialtyId)),
    );
  });

  afterAll(async () => {
    await databases.end();
  });

  it("writes the changed history at signing, preloads it in the next consultation and writes nothing when unchanged", async () => {
    const first = await newDraft({
      menarcheAge: 12,
      gravida: 2,
      para: 1,
      abortions: 1,
      cesareans: 0,
      contraceptiveMethod: "COPPER_IUD",
      lastCervicalScreeningDate: "2024-03-10",
      lastCervicalScreeningResult: "NILM",
      lmp: "2026-11-20",
      currentPregnancy: "NO",
      physicalExam: "Exame ginecológico sem alterações.",
    });
    await signClinicalRecord(clinic.scope, doctor, first, CLIENT_META);
    expect(await historyRowsOf(first)).toEqual([
      {
        code: "GYN_CONTRACEPTIVE_METHOD",
        value: null,
        valueCode: "COPPER_IUD",
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "GYN_LAST_CERVICAL_SCREENING_DATE",
        value: null,
        valueCode: null,
        valueDate: "2024-03-10",
        effectiveDatePrecision: "DAY",
      },
      {
        code: "GYN_LAST_CERVICAL_SCREENING_RESULT",
        value: null,
        valueCode: "NILM",
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "GYN_MENARCHE_AGE",
        value: 12,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "OB_ABORTIONS",
        value: 1,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "OB_CESAREANS",
        value: 0,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "OB_GRAVIDA",
        value: 2,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
      {
        code: "OB_PARA",
        value: 1,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
    ]);

    const second = await newDraft();
    const opened = await getClinicalRecordById(clinic.scope, doctor, second, CLIENT_META);
    expect(opened.specialtyPayload).toEqual(
      gynecologyPayload({
        menarcheAge: 12,
        gravida: 2,
        para: 1,
        abortions: 1,
        cesareans: 0,
        contraceptiveMethod: "COPPER_IUD",
        lastCervicalScreeningDate: "2024-03-10",
        lastCervicalScreeningResult: "NILM",
      }),
    );
    await signClinicalRecord(clinic.scope, doctor, second, CLIENT_META);
    expect(await historyRowsOf(second)).toEqual([]);

    const third = await newDraft();
    const preloaded = await getClinicalRecordById(clinic.scope, doctor, third, CLIENT_META);
    if (!isFormEnginePayload(preloaded.specialtyPayload))
      throw new Error("expected a form-engine payload");
    await updateClinicalRecord(
      clinic.scope,
      doctor,
      third,
      {
        specialtyPayload: gynecologyPayload({
          ...preloaded.specialtyPayload.values,
          gravida: 3,
          currentPregnancy: "YES",
        }),
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, third, CLIENT_META);
    expect(await historyRowsOf(third)).toEqual([
      {
        code: "OB_GRAVIDA",
        value: 3,
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
    ]);
  });

  it("refuses a gynecology value for a male patient (422) and shows nothing to project", async () => {
    const patientId = await clinic.fixtures.patient();
    await clinic.scope.run((tx) =>
      tx.update(patients).set({ biologicalSex: "MALE" }).where(eq(patients.id, patientId)),
    );
    const encounterId = await newEncounter(patientId);

    const refused = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload: gynecologyPayload({ gravida: 1 }) },
      CLIENT_META,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ClinicalValidationError);
    expect(refused).toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Campo não se aplica a este paciente. (campo: gravida)",
    });

    const empty = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload: gynecologyPayload({}) },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, empty.id, CLIENT_META);
    expect(await historyRowsOf(empty.id)).toEqual([]);
  });

  it("writes one row when two prontuários of the patient sign the same changed history together", async () => {
    const [a, b] = [await newDraft({ para: 4 }), await newDraft({ para: 4 })];
    const before = await patientRowsOf("OB_PARA");

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockPatient(tx, graph.patientId),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, a, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, b, CLIENT_META),
      ],
    });

    expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await patientRowsOf("OB_PARA")) - before).toBe(1);
  });

  it("signs once when two signatures race, and an edit racing the signature is a success or a 409", async () => {
    const recordId = await newDraft({ abortions: 2 });
    const before = await patientRowsOf("OB_ABORTIONS");
    const holdRecord = async (tx: TenantTx): Promise<void> => {
      await tx
        .select({ id: clinicalRecords.id })
        .from(clinicalRecords)
        .where(eq(clinicalRecords.id, recordId))
        .for("update");
    };

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: holdRecord,
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META),
        () =>
          updateClinicalRecord(
            clinic.scope,
            doctor,
            recordId,
            { specialtyPayload: gynecologyPayload({ abortions: 3 }) },
            CLIENT_META,
          ),
      ],
    });

    expectSuccessOr409(outcomes);
    const signs = outcomes.slice(0, 2).filter((outcome) => outcome.status === "fulfilled");
    expect(signs).toHaveLength(1);
    const signed = await getClinicalRecordById(clinic.scope, doctor, recordId, CLIENT_META);
    if (!isFormEnginePayload(signed.specialtyPayload))
      throw new Error("expected a form-engine payload");
    const rows = await historyRowsOf(recordId);
    expect(rows).toEqual([
      {
        code: "OB_ABORTIONS",
        value: signed.specialtyPayload.values["abortions"],
        valueCode: null,
        valueDate: null,
        effectiveDatePrecision: "DAY",
      },
    ]);
    expect((await patientRowsOf("OB_ABORTIONS")) - before).toBe(1);
  });

  it("keeps a newer history value when a draft opened before it signs its prefilled value unchanged (review I4)", async () => {
    const patientId = await clinic.fixtures.patient();
    const draftFor = async (values: FormValues = {}): Promise<string> =>
      (
        await createClinicalRecord(
          clinic.scope,
          doctor,
          {
            encounterId: await newEncounter(patientId),
            specialtyPayload: gynecologyPayload(values),
          },
          CLIENT_META,
        )
      ).id;
    const prefilledPara = async (recordId: string): Promise<unknown> => {
      const record = await getClinicalRecordById(clinic.scope, doctor, recordId, CLIENT_META);
      if (!isFormEnginePayload(record.specialtyPayload))
        throw new Error("expected a form-engine payload");
      return record.specialtyPayload.values["para"];
    };
    const paraRowsOf = async (recordId: string) =>
      (await historyRowsOf(recordId))
        .filter((row) => row.code === "OB_PARA")
        .map((row) => row.value);

    await signClinicalRecord(clinic.scope, doctor, await draftFor({ para: 2 }), CLIENT_META);
    // Doctor A opens a draft: it is prefilled with para = 2.
    const stale = await draftFor();
    const edited = await draftFor();
    expect(await prefilledPara(stale)).toBe(2);
    // Doctor B records para = 3 in another encounter.
    await signClinicalRecord(clinic.scope, doctor, await draftFor({ para: 3 }), CLIENT_META);

    // A signs without touching the field: the stale 2 must not revert the patient's history.
    await signClinicalRecord(clinic.scope, doctor, stale, CLIENT_META);
    expect(await paraRowsOf(stale)).toEqual([]);
    expect(await prefilledPara(await draftFor())).toBe(3);

    // A doctor who changed the prefilled value states a new one: it is written.
    await updateClinicalRecord(
      clinic.scope,
      doctor,
      edited,
      { specialtyPayload: gynecologyPayload({ para: 4 }) },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, edited, CLIENT_META);
    expect(await paraRowsOf(edited)).toEqual([4]);
    expect(await prefilledPara(await draftFor())).toBe(4);
  });
});
