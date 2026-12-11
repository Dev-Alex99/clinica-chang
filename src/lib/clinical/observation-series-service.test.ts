import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, observations } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { recordTriage } from "@/lib/triage/triage-service";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createClinicalRecord, signClinicalRecord } from "./clinical-service";
import { listObservationSeries } from "./observation-series-service";
import type { ObservationSeries } from "./observation-series-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-observation-series",
};

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => undefined,
    (error: unknown) => error,
  );
}

function valuesOf(
  series: readonly ObservationSeries[],
  code: string,
): (number | null)[] | undefined {
  return series.find((entry) => entry.code === code)?.points.map((point) => point.value);
}

describe("listObservationSeries (spec 04, D3)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let doctorOfA: AuthActor;
  let doctorOfB: AuthActor;
  let patientId: string;

  async function newEncounter(): Promise<string> {
    return clinicA.fixtures.encounter({
      patientId,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
    });
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    doctorOfA = doctorActor(graphA);
    doctorOfB = doctorActor(await clinicB.fixtures.encounterGraph());

    // Triage: BP 140/90, HR 88, 80 kg, 170 cm; then corrected to BP 150/90 with the HR cleared.
    patientId = await clinicA.fixtures.patient();
    const triaged = await newEncounter();
    const first = {
      chiefComplaint: "Cefaleia",
      vitalSigns: { bpSystolic: 140, bpDiastolic: 90, heartRate: 88, weightKg: 80, heightCm: 170 },
    };
    await recordTriage(clinicA.scope, doctorOfA, triaged, first, CLIENT_META);
    await recordTriage(
      clinicA.scope,
      doctorOfA,
      triaged,
      {
        chiefComplaint: "Cefaleia",
        vitalSigns: { bpSystolic: 150, bpDiastolic: 90, weightKg: 80, heightCm: 170 },
      },
      CLIENT_META,
    );

    // A later consultation measures 82 kg.
    const consulted = await newEncounter();
    const record = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId: consulted,
        vitalSigns: { weightKg: 82 },
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("hides a corrected value, leaves a retracted code without a current value, and derives the BMI without storing it", async () => {
    const { series } = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      {},
      CLIENT_META,
    );

    expect(valuesOf(series, "BP_SYSTOLIC")).toEqual([150]);
    expect(valuesOf(series, "BP_DIASTOLIC")).toEqual([90]);
    expect(series.find((entry) => entry.code === "HEART_RATE")).toBeUndefined();
    expect(valuesOf(series, "WEIGHT")).toEqual([80, 82]);
    expect(valuesOf(series, "HEIGHT")).toEqual([170]);
    // 80 / 1.70² = 27.68 and 82 / 1.70² = 28.37, one decimal.
    expect(valuesOf(series, "BMI")).toEqual([27.7, 28.4]);
    expect(series.find((entry) => entry.code === "BMI")).toMatchObject({
      derived: true,
      unit: "kg/m2",
    });

    const weight = series.find((entry) => entry.code === "WEIGHT");
    expect(weight).toMatchObject({
      displayPt: "Peso (kg)",
      category: "VITAL",
      unit: "kg",
      derived: false,
    });
    expect(weight?.points.map((point) => point.source)).toEqual(["TRIAGE", "CONSULTATION"]);
    expect(weight?.points[0]?.recordedBy.userId).toBe(doctorOfA.userId);
    expect(weight?.points[0]?.recordedBy.name.length).toBeGreaterThan(0);
    expect(series.map((entry) => entry.code)).toEqual([
      "BP_SYSTOLIC",
      "BP_DIASTOLIC",
      "WEIGHT",
      "HEIGHT",
      "BMI",
    ]);

    const storedCodes = await databases.owner
      .selectDistinct({ code: observations.code })
      .from(observations)
      .where(eq(observations.patientId, patientId));
    expect(storedCodes.map((row) => row.code)).not.toContain("BMI");
  });

  it("filters by code, deriving the BMI from weight and height it does not return", async () => {
    const onlyBmi = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      { codes: ["BMI"] },
      CLIENT_META,
    );
    expect(onlyBmi.series.map((entry) => entry.code)).toEqual(["BMI"]);
    expect(valuesOf(onlyBmi.series, "BMI")).toEqual([27.7, 28.4]);

    const pressure = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      { codes: ["BP_SYSTOLIC", "BP_DIASTOLIC"] },
      CLIENT_META,
    );
    expect(pressure.series.map((entry) => entry.code)).toEqual(["BP_SYSTOLIC", "BP_DIASTOLIC"]);

    const future = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      { from: new Date(Date.now() + 86_400_000).toISOString() },
      CLIENT_META,
    );
    expect(future.series).toEqual([]);

    const labs = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      { category: "LAB" },
      CLIENT_META,
    );
    expect(labs.series).toEqual([]);
  });

  it("audits the read as OBSERVATIONS_VIEWED with row and code counts and no clinical value", async () => {
    const { series } = await listObservationSeries(
      clinicA.scope,
      doctorOfA,
      patientId,
      {},
      CLIENT_META,
    );

    const audits = await databases.owner
      .select({ metadata: auditLogs.metadata, resourceType: auditLogs.resourceType })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "OBSERVATIONS_VIEWED"),
          eq(auditLogs.actorId, doctorOfA.userId),
        ),
      );
    const last = audits.at(-1);
    expect(last?.resourceType).toBe("observation");
    // BP 150, BP 90, 80 and 82 kg, 170 cm: five stored rows in four codes; the BMI is not a row.
    expect(last?.metadata).toEqual({
      resultCount: 5,
      codeCount: 4,
      accessBasis: "ASSIGNED_ENCOUNTER",
    });
    expect(series.length).toBe(5);
    const metadataText = JSON.stringify(last?.metadata);
    for (const value of ["150", "82", "170", "27.7"]) {
      expect(metadataText).not.toContain(value);
    }
  });

  it("refuses a secretary with 403 and answers 404 for another clinic's patient", async () => {
    const secretary = secretaryActor(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    expect(
      await rejection(listObservationSeries(clinicA.scope, secretary, patientId, {}, CLIENT_META)),
    ).toMatchObject({
      statusCode: 403,
    });

    expect(
      await rejection(listObservationSeries(clinicB.scope, doctorOfB, patientId, {}, CLIENT_META)),
    ).toBeInstanceOf(PatientNotFoundError);
  });
});
