import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, specialties, observations } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { getEncounterTriage, recordTriage, TriageLockedError } from "@/lib/triage/triage-service";
import { lockEncounter } from "@/db/row-locks";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { createClinicalRecord, signClinicalRecord, updateClinicalRecord } from "./clinical-service";
import { createDefaultSpecialtyPayload } from "./specialty-form-key";
import { VITAL_SIGN_CODES } from "./vital-sign-codes";
import { listLatestVitalSigns } from "./vital-signs-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-vital-signs",
};
const VITAL_SIGN_CODE_ARRAY = sql`ARRAY[${sql.join(
  VITAL_SIGN_CODES.map((code) => sql`${code}`),
  sql`, `,
)}]::varchar[]`;
const APPEND_ONLY_VIOLATION = "42501";
const CHECK_VIOLATION = "23514";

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

describe("Vital signs as coded measurements (spec 03, ticket 05)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let doctorOfA: AuthActor;
  let doctorOfB: AuthActor;

  async function newEncounter(specialtyId = graphA.specialtyId): Promise<string> {
    return clinicA.fixtures.encounter({
      patientId: graphA.patientId,
      professionalId: graphA.professionalId,
      specialtyId,
      roomId: graphA.roomId,
    });
  }

  async function measurementsOf(clinicalRecordId: string) {
    return (
      databases.owner
        .select({
          code: observations.code,
          value: observations.value,
          unit: observations.unit,
          source: observations.source,
          recordedByUserId: observations.recordedByUserId,
          clinicId: observations.clinicId,
        })
        .from(observations)
        .where(eq(observations.clinicalRecordId, clinicalRecordId))
        // In `VITAL_SIGN_CODES` order, as the vital_sign_code enum sorted them before spec 04.
        .orderBy(sql`array_position(${VITAL_SIGN_CODE_ARRAY}, ${observations.code})`)
    );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    doctorOfA = doctorActor(graphA);
    doctorOfB = doctorActor(await clinicB.fixtures.encounterGraph());
  });

  afterAll(async () => {
    await databases.end();
  });

  it("writes one CONSULTATION row per value when a prontuário with BP 130/85 is signed, and none for a draft", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId,
        vitalSigns: { bpSystolic: 130, bpDiastolic: 85 },
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await updateClinicalRecord(
      clinicA.scope,
      doctorOfA,
      record.id,
      { subjective: "Cefaleia." },
      CLIENT_META,
    );

    expect(await measurementsOf(record.id)).toEqual([]);

    await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);

    const common = {
      source: "CONSULTATION",
      recordedByUserId: doctorOfA.userId,
      clinicId: clinicA.clinicId,
    };
    expect(await measurementsOf(record.id)).toEqual([
      { code: "BP_SYSTOLIC", value: 130, unit: "mm[Hg]", ...common },
      { code: "BP_DIASTOLIC", value: 85, unit: "mm[Hg]", ...common },
    ]);
  });

  it("records and signs vital signs on an Alergologia prontuário", async () => {
    const alergologiaId = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(specialties).values({
        id: alergologiaId,
        code: `ALG_${randomBytes(4).toString("hex")}`,
        namePt: "Alergologia de Teste",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "allergy_immunology_v1",
      }),
    );
    const encounterId = await newEncounter(alergologiaId);
    const record = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId,
        vitalSigns: { spo2: 97, respiratoryRate: 18, weightKg: 22.4 },
        specialtyPayload: createDefaultSpecialtyPayload("ALERGOLOGIA"),
      },
      CLIENT_META,
    );
    const signed = await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);

    expect(signed.vitalSigns).toEqual({ spo2: 97, respiratoryRate: 18, weightKg: 22.4 });
    expect(
      (await measurementsOf(record.id)).map(({ code, value, unit }) => ({ code, value, unit })),
    ).toEqual([
      { code: "RESPIRATORY_RATE", value: 18, unit: "/min" },
      { code: "SPO2", value: 97, unit: "%" },
      { code: "WEIGHT", value: 22.4, unit: "kg" },
    ]);
  });

  it("refuses UPDATE and DELETE of a measurement to the app role, and an INSERT with neither a prontuário nor a triage", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId,
        vitalSigns: { heartRate: 70 },
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);
    const where = eq(observations.clinicalRecordId, record.id);

    expect(
      await rejectionCode(
        clinicA.scope.run((tx) => tx.update(observations).set({ value: 71 }).where(where)),
      ),
    ).toBe(APPEND_ONLY_VIOLATION);
    expect(
      await rejectionCode(clinicA.scope.run((tx) => tx.delete(observations).where(where))),
    ).toBe(APPEND_ONLY_VIOLATION);
    expect(
      await rejectionCode(
        clinicA.scope.run((tx) =>
          tx.execute(sql`
            INSERT INTO observations
              (id, patient_id, encounter_id, code, value, unit, measured_at, source, recorded_by_user_id)
            VALUES (${generateUuidV7()}, ${graphA.patientId}, ${encounterId}, 'HEART_RATE', 70, '/min', now(),
              'CONSULTATION', ${doctorOfA.userId})`),
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(await measurementsOf(record.id)).toHaveLength(1);
  });

  it("refuses a value outside its code's range at the database", async () => {
    expect(
      await rejectionCode(
        clinicA.scope.run((tx) =>
          tx.insert(observations).values({
            patientId: graphA.patientId,
            encounterId: graphA.encounterId,
            clinicalRecordId: graphA.clinicalRecordId,
            code: "SPO2",
            value: 101,
            unit: "%",
            measuredAt: new Date(),
            source: "CONSULTATION",
            recordedByUserId: doctorOfA.userId,
          }),
        ),
      ),
    ).toBe("23514");
  });

  it("lists the latest value of each code with its date and the BMI, and audits the read", async () => {
    const patientId = await clinicA.fixtures.patient();
    const signWith = async (vitalSigns: Record<string, number>): Promise<void> => {
      const encounterId = await clinicA.fixtures.encounter({
        patientId,
        professionalId: graphA.professionalId,
        specialtyId: graphA.specialtyId,
        roomId: graphA.roomId,
      });
      const record = await createClinicalRecord(
        clinicA.scope,
        doctorOfA,
        {
          encounterId,
          vitalSigns,
          specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
        },
        CLIENT_META,
      );
      await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);
    };
    await signWith({ weightKg: 80, heightCm: 176, heartRate: 90 });
    await signWith({ weightKg: 81.5, bpSystolic: 128 });

    const latest = await listLatestVitalSigns(clinicA.scope, doctorOfA, patientId, CLIENT_META);

    expect(latest.measurements.map(({ code, value }) => ({ code, value }))).toEqual([
      { code: "BP_SYSTOLIC", value: 128 },
      { code: "HEART_RATE", value: 90 },
      { code: "WEIGHT", value: 81.5 },
      { code: "HEIGHT", value: 176 },
    ]);
    expect(
      latest.measurements.every((m) => m.measuredAt instanceof Date && m.unit.length > 0),
    ).toBe(true);
    expect(latest.bmi).toBe(26.3);

    const audits = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "OBSERVATIONS_VIEWED")));
    expect(audits).toHaveLength(1);
  });

  it("writes no CONSULTATION row for triage values brought in unchanged, and only the changed one otherwise", async () => {
    const triageVitals = { bpSystolic: 140, bpDiastolic: 90, heartRate: 88 };
    async function signWithTriage(vitalSigns: Record<string, number>): Promise<string> {
      const encounterId = await newEncounter();
      const triage = await recordTriage(
        clinicA.scope,
        doctorOfA,
        encounterId,
        { chiefComplaint: "Cefaleia", vitalSigns: triageVitals },
        CLIENT_META,
      );
      const record = await createClinicalRecord(
        clinicA.scope,
        doctorOfA,
        {
          encounterId,
          vitalSigns: { ...vitalSigns, triageId: triage.id },
          specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
        },
        CLIENT_META,
      );
      await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);
      return record.id;
    }

    const unchanged = await signWithTriage(triageVitals);
    expect(await measurementsOf(unchanged)).toEqual([]);

    const oneChanged = await signWithTriage({ ...triageVitals, heartRate: 76 });
    expect(
      (await measurementsOf(oneChanged)).map((row) => [row.code, row.value, row.source]),
    ).toEqual([["HEART_RATE", 76, "CONSULTATION"]]);
  });

  it("keeps the measurements of clinic A invisible to clinic B", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId,
        vitalSigns: { temperatureC: 37.8 },
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinicA.scope, doctorOfA, record.id, CLIENT_META);

    await expect(
      listLatestVitalSigns(clinicB.scope, doctorOfB, graphA.patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    const visibleToB = await clinicB.scope.run((tx) =>
      tx.select({ id: observations.id }).from(observations).where(where(record.id)),
    );
    expect(visibleToB).toEqual([]);
    const own = await listLatestVitalSigns(clinicA.scope, doctorOfA, graphA.patientId, CLIENT_META);
    expect(own.measurements.map((m) => m.code)).toContain("TEMPERATURE");

    function where(recordId: string) {
      return eq(observations.clinicalRecordId, recordId);
    }
  });

  describe("a signed record's triage values stay what it signed (review I4)", () => {
    const TRIAGE_VITALS = { bpSystolic: 120, bpDiastolic: 80 };

    async function draftWithTriage(): Promise<{ encounterId: string; recordId: string }> {
      const encounterId = await newEncounter();
      const triage = await recordTriage(
        clinicA.scope,
        doctorOfA,
        encounterId,
        { chiefComplaint: "Cefaleia", vitalSigns: TRIAGE_VITALS },
        CLIENT_META,
      );
      const record = await createClinicalRecord(
        clinicA.scope,
        doctorOfA,
        {
          encounterId,
          vitalSigns: { ...TRIAGE_VITALS, triageId: triage.id },
          specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
        },
        CLIENT_META,
      );
      return { encounterId, recordId: record.id };
    }

    function editTriage(encounterId: string): Promise<unknown> {
      return recordTriage(
        clinicA.scope,
        doctorOfA,
        encounterId,
        { chiefComplaint: "Cefaleia", vitalSigns: { bpSystolic: 140, bpDiastolic: 80 } },
        CLIENT_META,
      ).then(
        () => "saved",
        (error: unknown) => error,
      );
    }

    async function triageSystolic(encounterId: string): Promise<number | undefined> {
      const { triage } = await getEncounterTriage(
        clinicA.scope,
        doctorOfA,
        encounterId,
        CLIENT_META,
      );
      return triage?.vitalSigns.bpSystolic;
    }

    it("refuses a triage edit after the record was signed, even before the consultation started", async () => {
      const { encounterId, recordId } = await draftWithTriage();
      await signClinicalRecord(clinicA.scope, doctorOfA, recordId, CLIENT_META);

      expect(await editTriage(encounterId)).toBeInstanceOf(TriageLockedError);
      expect(await triageSystolic(encounterId)).toBe(120);
    });

    it("refuses a triage edit that races the signature", async () => {
      const { encounterId, recordId } = await draftWithTriage();
      const racers: Promise<unknown>[] = [];

      await clinicA.scope.run(async (tx) => {
        // Holds the encounter, so the signature queues first and the triage edit behind it.
        await lockEncounter(tx, encounterId);
        const holder = await backendPid(tx);
        racers.push(
          signClinicalRecord(clinicA.scope, doctorOfA, recordId, CLIENT_META).then(
            (record) => record.status,
            (error: unknown) => error,
          ),
        );
        await waitUntilBlockedBehind(databases.owner, holder, 1);
        racers.push(editTriage(encounterId));
        await waitUntilBlockedBehind(databases.owner, holder, 2);
      });

      const [signed, edited] = await Promise.all(racers);
      expect(signed).toBe("SIGNED");
      expect(edited).toBeInstanceOf(TriageLockedError);
      expect(await triageSystolic(encounterId)).toBe(120);
    });
  });
});
