import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockEncounter } from "@/db/row-locks";
import { clinicalRecords, observations, patients, specialties } from "@/db/schema";
import { syncObservationCodes } from "@/db/seed-observation-codes";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  createClinicalDocument,
  downloadClinicalDocumentPdf,
} from "@/lib/documents/document-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { testUltrasoundDefinition } from "@/test/fixtures/ultrasound-test-definition";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { insertLegacyClinicalDraft } from "@/test/legacy-clinical-record";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import {
  createClinicalRecord,
  getClinicalRecordById,
  signClinicalRecord,
  updateClinicalRecord,
} from "../clinical-service";
import type { UltrassonografiaPayload, UltrassonografiaV2Payload } from "../clinical-schemas";
import { ClinicalValidationError } from "../clinical-errors";
import { ultrasoundObservationCodeSeeds, registerUltrasoundExamDefinition } from "./exam-catalog";
import { ultrasoundReportText } from "./report-evaluation";
import type { UltrasoundReportValues } from "./report-payload";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-ultrasound-report",
};

/** A definition that exists only in this test: no production code knows it. */
const SUFFIX = randomBytes(3).toString("hex").toUpperCase();
const DEFINITION = registerUltrasoundExamDefinition(testUltrasoundDefinition(SUFFIX));
const CODE = (dimension: string) => `USG_T${SUFFIX}_LESION_${dimension}`;

function report(values: Partial<UltrasoundReportValues> = {}): UltrassonografiaV2Payload {
  return {
    specialty: "ULTRASSONOGRAFIA",
    schemaVersion: 2,
    values: {
      examTemplateKey: DEFINITION.key,
      examTemplateVersion: 1,
      clinicalIndication: "Nódulos palpáveis em região cervical.",
      equipment: null,
      findingsByRegion: {
        general: "Estruturas de aspecto habitual.",
        lesions: "Lesões focais descritas abaixo.",
      },
      groupItems: { lesion: 2 },
      measurements: [
        { measurementId: "lesion_length", item: 1, value: 2 },
        { measurementId: "lesion_width", item: 1, value: 1.5 },
        { measurementId: "lesion_depth", item: 1, value: 1 },
        { measurementId: "lesion_length", item: 2, value: 1.2 },
      ],
      classifications: [
        {
          classificationId: "lesion_score",
          item: 1,
          answers: { composition: ["SOLID"], foci: ["PUNCTATE"] },
          category: "L3",
        },
        { classificationId: "overall", item: null, answers: {}, category: "G1" },
      ],
      impression: "Lesão 1 suspeita; lesão 2 de aspecto benigno.",
      ...values,
    },
  };
}

describe("ultrasound report engine: a new exam type is only data (spec 04, D8)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let ultrasoundSpecialtyId: string;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;

  async function newEncounter(patientId = graph.patientId): Promise<string> {
    return clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: ultrasoundSpecialtyId,
      roomId: graph.roomId,
    });
  }

  async function observationsOf(clinicalRecordId: string) {
    const rows = await databases.owner
      .select({
        code: observations.code,
        value: observations.value,
        unit: observations.unit,
        qualifier: observations.qualifier,
      })
      .from(observations)
      .where(eq(observations.clinicalRecordId, clinicalRecordId));
    return rows.sort((a, b) =>
      `${a.qualifier ?? ""}${a.code}`.localeCompare(`${b.qualifier ?? ""}${b.code}`),
    );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    // What the deploy bootstrap does for shipped definitions: load the codes this one declares.
    await syncObservationCodes(databases.owner, ultrasoundObservationCodeSeeds([DEFINITION]));
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    ultrasoundSpecialtyId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(specialties).values({
        id: ultrasoundSpecialtyId,
        code: `USG_${randomBytes(4).toString("hex")}`,
        namePt: "Ultrassonografia de Teste",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "ultrasound_v1",
      }),
    );
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-usg-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
  });

  afterAll(async () => {
    await databases.end();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("validates, signs and projects each measurement with its unit and lesion qualifier", async () => {
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId: await newEncounter(), specialtyPayload: report() },
      CLIENT_META,
    );
    expect(record.schemaVersion).toBe("ultrasound_v2");
    expect(await observationsOf(record.id)).toEqual([]);

    await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);

    expect(await observationsOf(record.id)).toEqual([
      { code: CODE("DEPTH"), value: 1, unit: "cm", qualifier: "Lesão 1" },
      { code: CODE("LENGTH"), value: 2, unit: "cm", qualifier: "Lesão 1" },
      { code: CODE("WIDTH"), value: 1.5, unit: "cm", qualifier: "Lesão 1" },
      { code: CODE("LENGTH"), value: 1.2, unit: "cm", qualifier: "Lesão 2" },
    ]);
  });

  it("projects a coded field as a coded observation of its item, read by its normal mark (review N26), and prints its answer", async () => {
    const payload = report({
      codedValues: [
        { fieldId: "lesion_vascularity", item: 1, code: "PRESENT" },
        { fieldId: "lesion_vascularity", item: 2, code: "ABSENT" },
      ],
    });
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId: await newEncounter(), specialtyPayload: payload },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);

    const coded = await databases.owner
      .select({
        qualifier: observations.qualifier,
        valueCode: observations.valueCode,
        interpretation: observations.interpretation,
      })
      .from(observations)
      .where(eq(observations.clinicalRecordId, record.id));
    expect(
      coded
        .filter((row) => row.valueCode !== null)
        .sort((a, b) => (a.qualifier ?? "").localeCompare(b.qualifier ?? "")),
    ).toEqual([
      { qualifier: "Lesão 1", valueCode: "PRESENT", interpretation: "ABNORMAL" },
      { qualifier: "Lesão 2", valueCode: "ABSENT", interpretation: "NORMAL" },
    ]);
    expect(ultrasoundReportText(DEFINITION, payload.values).findings).toContain(
      "Lesão 1 — Vascularização ao Doppler: Presente",
    );
  });

  it("keeps a report written before coded fields existed byte for byte: same payload and hash once signed", async () => {
    const before = report();
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId: await newEncounter(), specialtyPayload: before },
      CLIENT_META,
    );
    const signed = await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);
    const read = await getClinicalRecordById(clinic.scope, doctor, record.id, CLIENT_META);
    // `toStrictEqual`: no key the reader added (`codedValues`, `dates`) even as `undefined`.
    expect(read.specialtyPayload).toStrictEqual(before);
    expect(read.contentHash).toBe(signed.contentHash);
  });

  it.each([
    [
      "an answer outside the coded field's list",
      { codedValues: [{ fieldId: "lesion_vascularity", item: 1, code: "MAYBE" }] },
      "Vascularização ao Doppler: resposta inexistente.",
    ],
    [
      "a coded field the exam does not have",
      { codedValues: [{ fieldId: "liver_patency", item: null, code: "YES" }] },
      "Campo inexistente neste exame.",
    ],
    [
      "a value outside the plausible range",
      { measurements: [{ measurementId: "lesion_length", item: 1, value: 25 }] },
      "Comprimento: informe um valor entre 0,1 e 20 cm.",
    ],
    [
      "more decimals than the measurement takes",
      { measurements: [{ measurementId: "lesion_length", item: 1, value: 2.25 }] },
      "Comprimento: use no máximo 1 casa(s) decimal(is).",
    ],
    [
      "a lesion that does not exist",
      { measurements: [{ measurementId: "lesion_length", item: 3, value: 2 }] },
      "Item inexistente.",
    ],
    [
      "a category outside the classification",
      {
        classifications: [{ classificationId: "overall", item: null, answers: {}, category: "G9" }],
      },
      "Categoria inexistente nesta classificação.",
    ],
    [
      "a region the exam does not have",
      { findingsByRegion: { liver: "Normal." } },
      "Região inexistente neste exame.",
    ],
  ])("refuses %s with a pt-BR message", async (_name, change, message) => {
    const attempt = createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId: await newEncounter(), specialtyPayload: report(change) },
      CLIENT_META,
    );
    const error: unknown = await attempt.then(
      () => null,
      (rejection: unknown) => rejection,
    );
    expect(error).toBeInstanceOf(ZodError);
    expect(error instanceof ZodError ? error.issues.map((issue) => issue.message) : []).toContain(
      message,
    );
  });

  it("prints the regions, values, computed volume and chosen categories in the report PDF", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload: report() },
      CLIENT_META,
    );
    const signed = await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);
    if (
      signed.specialtyPayload.specialty !== "ULTRASSONOGRAFIA" ||
      signed.specialtyPayload.schemaVersion !== 2
    ) {
      throw new Error("Expected a v2 ultrasound report");
    }
    const text = ultrasoundReportText(DEFINITION, signed.specialtyPayload.values);

    const document = await createClinicalDocument(
      clinic.scope,
      doctor,
      {
        encounterId,
        documentType: "ULTRASOUND_REPORT",
        examTitle: text.examTitle,
        findings: text.findings,
        impression: text.impression ?? "",
        body: "",
      },
      CLIENT_META,
      documentStore,
    );
    const pdf = await downloadClinicalDocumentPdf(
      clinic.scope,
      doctor,
      document.id,
      CLIENT_META,
      documentStore,
    );
    const pdfText = await extractPdfRawStreamText(pdf.bytes);

    for (const expected of [
      "Ultrassonografia de Teste",
      "Lesões: Lesões focais descritas abaixo.",
      // The PDF's WinAnsi font prints the em dash as a hyphen.
      "Lesão 1 - Comprimento: 2,0 cm",
      "Lesão 2 - Comprimento: 1,2 cm",
      "Lesão 1 - Volume da lesão (calculado): 1,57 mL",
      "Lesão 1 - Escore de teste: Nível 3 - Descrição de Nível 3. Recomendação: Punção aspirativa.",
      "Classificação geral: Achado benigno",
      "Lesão 1 suspeita",
    ]) {
      expect(pdfText).toContain(expected);
    }
  });

  it("refuses an exam type of another biological sex (422)", async () => {
    const definition = registerUltrasoundExamDefinition({
      ...testUltrasoundDefinition(SUFFIX),
      key: `${DEFINITION.key}_f`,
      applicableSex: "FEMALE",
    });
    const malePatientId = await clinic.fixtures.patient();
    await databases.owner
      .update(patients)
      .set({ biologicalSex: "MALE" })
      .where(eq(patients.id, malePatientId));

    const attempt = createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId: await newEncounter(malePatientId),
        specialtyPayload: report({ examTemplateKey: definition.key }),
      },
      CLIENT_META,
    );
    await expect(attempt).rejects.toBeInstanceOf(ClinicalValidationError);
    await expect(attempt).rejects.toMatchObject({ statusCode: 422 });
  });

  it("reads and exports a signed v1 report exactly as it was signed, projecting nothing", async () => {
    const legacy: UltrassonografiaPayload = {
      specialty: "ULTRASSONOGRAFIA",
      schemaVersion: 1,
      examType: "Ultrassonografia de Abdome Total",
      clinicalIndication: "Dor em hipocôndrio direito",
      equipment: null,
      probe: "Convexo 3,5 MHz",
      findingsByRegion: [{ region: "Fígado", description: "Esteatose hepática leve." }],
      conclusion: "Esteatose hepática grau I.",
      recommendations: null,
    };
    // A v1 draft saved before spec 04: no new record is created in v1 (review I12).
    const record = {
      id: await insertLegacyClinicalDraft(clinic.scope, await newEncounter(), legacy, {
        subjective: "Controle de esteatose.",
      }),
    };
    const signed = await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);

    const read = await getClinicalRecordById(clinic.scope, doctor, record.id, CLIENT_META);
    expect(read.schemaVersion).toBe("ultrasound_v1");
    expect(read.specialtyPayload).toEqual(legacy);
    expect(read.contentHash).toBe(signed.contentHash);
    expect(await observationsOf(record.id)).toEqual([]);

    const exported = await exportPatientIntegralProntuarioPdf(
      clinic.scope,
      doctor,
      graph.patientId,
      CLIENT_META,
    );
    expect(await extractPdfRawStreamText(exported.pdfBytes)).toContain("Controle de esteatose.");
  });

  it("signs once when two signatures race, writing each measurement once", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload: report() },
      CLIENT_META,
    );

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockEncounter(tx, encounterId),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
        () => signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
      ],
    });

    expect(fulfilledValue(first)).toMatchObject({ status: "SIGNED" });
    expect(rejectionReason(second)).toMatchObject({ statusCode: 409 });
    expect(await observationsOf(record.id)).toHaveLength(4);
  });

  it("refuses an edit of the report that races its signature", async () => {
    const encounterId = await newEncounter();
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      { encounterId, specialtyPayload: report() },
      CLIENT_META,
    );

    const [signed, edited] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      // The edit locks the record row; the signature locks the encounter, then the record.
      hold: (tx) =>
        tx
          .select({ id: clinicalRecords.id })
          .from(clinicalRecords)
          .where(eq(clinicalRecords.id, record.id))
          .for("update"),
      racers: [
        () => signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META),
        () =>
          updateClinicalRecord(
            clinic.scope,
            doctor,
            record.id,
            {
              specialtyPayload: report({
                measurements: [{ measurementId: "lesion_length", item: 1, value: 3 }],
              }),
            },
            CLIENT_META,
          ),
      ],
    });

    expect(fulfilledValue(signed)).toMatchObject({ status: "SIGNED" });
    expect(rejectionReason(edited)).toMatchObject({ statusCode: 409 });
    expect((await observationsOf(record.id)).map((row) => row.value)).not.toContain(3);
  });
});
