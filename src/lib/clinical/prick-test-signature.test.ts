import { randomBytes } from "node:crypto";
import { asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinicalRecords, observations, specialties } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import { fulfilledValue, inDatabase, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { insertLegacyClinicalDraft } from "@/test/legacy-clinical-record";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalRecordImmutableError, ClinicalValidationError } from "./clinical-errors";
import type { SpecialtyPayloadInput } from "./clinical-schemas";
import {
  createClinicalRecord,
  getClinicalRecordById,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import { listObservationSeries } from "./observation-series-service";
import type { PrickTest } from "./prick-test";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prick-test",
};

function prickTest(overrides: Partial<PrickTest> = {}): PrickTest {
  return {
    panelKey: "AEROALLERGENS_STANDARD",
    antihistamineSuspended: "YES",
    positiveControlMm: 6,
    negativeControlMm: 0,
    results: [
      {
        allergen: "Dermatophagoides pteronyssinus",
        whealMm: 7,
        erythemaMm: 20,
        interpretation: null,
      },
      { allergen: "Epitélio de gato", whealMm: 2, erythemaMm: 5, interpretation: null },
      { allergen: "Blomia tropicalis", whealMm: null, erythemaMm: null, interpretation: null },
    ],
    ...overrides,
  };
}

function v2Payload(test: PrickTest | null): SpecialtyPayloadInput {
  return {
    specialty: "ALERGOLOGIA",
    schemaVersion: 2,
    values: { triggers: ["Ácaros"], prickTest: test },
  };
}

describe("Prick test 2.0 at the signature (spec 04, D7; ticket 11)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let alergologiaId: string;

  async function newRecord(specialtyPayload: SpecialtyPayloadInput): Promise<string> {
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: alergologiaId,
      roomId: graph.roomId,
    });
    if (specialtyPayload.schemaVersion === 1) {
      // A v1 draft is one saved before spec 04: no new record is created in v1 (review I12).
      return insertLegacyClinicalDraft(clinic.scope, encounterId, specialtyPayload);
    }
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload },
      CLIENT_META,
    );
    return record.id;
  }

  async function whealsOf(clinicalRecordId: string) {
    return databases.owner
      .select({
        code: observations.code,
        value: observations.value,
        unit: observations.unit,
        qualifier: observations.qualifier,
      })
      .from(observations)
      .where(eq(observations.clinicalRecordId, clinicalRecordId))
      .orderBy(asc(observations.qualifier));
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    alergologiaId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(specialties).values({
        id: alergologiaId,
        code: `ALG_${randomBytes(4).toString("hex")}`,
        namePt: "Alergologia de Teste",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "allergy_immunology_v1",
      }),
    );
  });

  afterAll(async () => {
    await databases.end();
  });

  it("refuses with 422 to sign a prick test with results but without its controls", async () => {
    const recordId = await newRecord(v2Payload(prickTest({ positiveControlMm: null })));

    const refusal = await signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META).catch(
      (error: unknown) => error,
    );

    expect(refusal).toBeInstanceOf(ClinicalValidationError);
    expect(refusal).toMatchObject({
      statusCode: 422,
      message:
        "Informe o controle positivo (histamina) e o controle negativo (solução salina) do prick test antes de assinar.",
    });
    expect(await whealsOf(recordId)).toEqual([]);
  });

  it("signs a prick test without measured results, and a draft keeps no controls until then", async () => {
    const recordId = await newRecord(
      v2Payload(prickTest({ positiveControlMm: null, negativeControlMm: null, results: [] })),
    );

    const signed = await signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META);

    expect(signed.status).toBe("SIGNED");
    expect(await whealsOf(recordId)).toEqual([]);
  });

  it("writes one PRICK_WHEAL_MM observation per measured allergen, qualified by it, and the series compares two dates", async () => {
    const firstId = await newRecord(v2Payload(prickTest()));
    await signClinicalRecord(clinic.scope, doctor, firstId, CLIENT_META);
    const secondId = await newRecord(
      v2Payload(
        prickTest({
          negativeControlMm: 1,
          results: [
            {
              allergen: "Dermatophagoides pteronyssinus",
              whealMm: 4.5,
              erythemaMm: 12,
              interpretation: "EQUIVOCAL",
            },
          ],
        }),
      ),
    );
    await signClinicalRecord(clinic.scope, doctor, secondId, CLIENT_META);

    expect(await whealsOf(firstId)).toEqual([
      { code: "PRICK_WHEAL_MM", value: 7, unit: "mm", qualifier: "Dermatophagoides pteronyssinus" },
      { code: "PRICK_WHEAL_MM", value: 2, unit: "mm", qualifier: "Epitélio de gato" },
    ]);
    const { series } = await listObservationSeries(
      clinic.scope,
      doctor,
      graph.patientId,
      { codes: ["PRICK_WHEAL_MM"] },
      CLIENT_META,
    );
    expect(series.map((entry) => entry.code)).toEqual(["PRICK_WHEAL_MM"]);
    // Other tests sign prick tests for the same patient: compare only the points of these two records.
    const signedIds = new Set(
      (
        await databases.owner
          .select({ id: observations.id })
          .from(observations)
          .where(inArray(observations.clinicalRecordId, [firstId, secondId]))
      ).map((row) => row.id),
    );
    const mites =
      series[0]?.points.filter(
        (point) =>
          point.id !== null &&
          signedIds.has(point.id) &&
          point.qualifier === "Dermatophagoides pteronyssinus",
      ) ?? [];
    expect(mites.map((point) => ({ value: point.value, unit: point.unit }))).toEqual([
      { value: 7, unit: "mm" },
      { value: 4.5, unit: "mm" },
    ]);
  });

  it("reads and exports a signed Alergologia v1 prontuário exactly as it was signed", async () => {
    const v1: SpecialtyPayloadInput = {
      specialty: "ALERGOLOGIA",
      schemaVersion: 1,
      triggers: ["Pólen"],
      prickTestResults: [{ allergen: "D. pteronyssinus", whealMm: 8, positive: true }],
      immunotherapyProtocol: null,
      anaphylaxisActionPlan: "Adrenalina IM.",
    };
    const recordId = await newRecord(v1);
    const signed = await signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META);

    const read = await getClinicalRecordById(clinic.scope, doctor, recordId, CLIENT_META);

    expect(read.specialtyPayload).toEqual(v1);
    expect(read.contentHash).toBe(signed.contentHash);
    const [stored] = await databases.owner
      .select({ schemaVersion: clinicalRecords.schemaVersion })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId));
    expect(stored?.schemaVersion).toBe("allergy_immunology_v1");
    expect(await whealsOf(recordId)).toEqual([]);
    const exported = await exportPatientIntegralProntuarioPdf(
      clinic.scope,
      doctor,
      graph.patientId,
      CLIENT_META,
    );
    expect(exported.pdfBytes.byteLength).toBeGreaterThan(0);
  });

  it("answers 409 to the second of two simultaneous signatures and projects the wheals once", async () => {
    const recordId = await newRecord(v2Payload(prickTest()));

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx
          .select({ id: clinicalRecords.id })
          .from(clinicalRecords)
          .where(eq(clinicalRecords.id, recordId))
          .for("update"),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({ status: "SIGNED" });
    expect(rejectionReason(second)).toBeInstanceOf(ClinicalRecordImmutableError);
    expect(await whealsOf(recordId)).toHaveLength(2);
  });

  it("answers 422 to a signature that waited behind an edit removing the controls", async () => {
    const recordId = await newRecord(v2Payload(prickTest()));

    const [edited, signature] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx
          .select({ id: clinicalRecords.id })
          .from(clinicalRecords)
          .where(eq(clinicalRecords.id, recordId))
          .for("update"),
      racers: [
        () =>
          updateClinicalRecord(
            clinic.scope,
            doctor,
            recordId,
            { specialtyPayload: v2Payload(prickTest({ negativeControlMm: null })) },
            CLIENT_META,
          ),
        () => signClinicalRecord(clinic.scope, doctor, recordId, CLIENT_META),
      ],
    });

    expect(fulfilledValue(edited)).toMatchObject({ status: "DRAFT" });
    expect(rejectionReason(signature)).toBeInstanceOf(ClinicalValidationError);
    expect(await whealsOf(recordId)).toEqual([]);
  });
});
