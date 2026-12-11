import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockClinicalRecord } from "@/db/row-locks";
import { auditLogs, clinicalRecordImages, clinicalRecords } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { LocalFilesystemAttachmentStorage } from "@/lib/attachments/attachment-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { MAX_REPORT_PDF_IMAGES } from "@/lib/clinical/report-images/report-image-schemas";
import type { ReportImageDto } from "@/lib/clinical/report-images/report-image-schemas";
import {
  addReportImages,
  arrangeReportImages,
} from "@/lib/clinical/report-images/report-images-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { REPORT_TEST_JPEG, REPORT_TEST_PNG } from "@/test/fixtures/report-images";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createClinicalDocument, downloadClinicalDocumentPdf } from "./document-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-report-images-pdf",
};

/** The images a PDF holds: its image XObjects, without the alpha masks (`SMask`) of PNG images. */
async function embeddedImageCount(pdfBytes: Uint8Array): Promise<number> {
  const pdf = await PDFDocument.load(pdfBytes);
  const images: string[] = [];
  const masks = new Set<string>();
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")
    ) {
      images.push(ref.toString());
      const mask = object.dict.get(PDFName.of("SMask"));
      if (mask !== undefined) {
        masks.add(mask.toString());
      }
    }
  }
  return images.filter((ref) => !masks.has(ref)).length;
}

describe("The laudo PDF embeds the report's chosen images (spec 04, D8; ticket 19)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let attachmentStorage: LocalFilesystemAttachmentStorage;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-report-images-pdf-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
    attachmentStorage = new LocalFilesystemAttachmentStorage(
      join(tempDir, "attachments"),
      "test-attachments",
    );
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  async function newRecord(): Promise<{ encounterId: string; recordId: string }> {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    const recordId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(clinicalRecords).values({
        id: recordId,
        encounterId,
        patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        schemaVersion: "ultrasound_v2",
      }),
    );
    return { encounterId, recordId };
  }

  function addImages(recordId: string, count: number): Promise<readonly ReportImageDto[]> {
    const files = Array.from({ length: count }, (_, index) =>
      index % 2 === 0
        ? {
            fileName: `corte-${String(index + 1)}.jpg`,
            mimeType: "image/jpeg",
            data: REPORT_TEST_JPEG,
          }
        : {
            fileName: `corte-${String(index + 1)}.png`,
            mimeType: "image/png",
            data: REPORT_TEST_PNG,
          },
    );
    return addReportImages(clinic.scope, doctor, recordId, files, CLIENT_META, attachmentStorage);
  }

  async function issueReport(encounterId: string): Promise<{ id: string; pdf: Uint8Array }> {
    const document = await createClinicalDocument(
      clinic.scope,
      doctor,
      {
        idempotencyKey: randomUUID(),
        encounterId,
        documentType: "ULTRASOUND_REPORT",
        examTitle: "Ultrassonografia de Abdome Total",
        findings: ["Fígado de dimensões normais."],
        impression: "Exame dentro dos limites da normalidade.",
        body: "",
      },
      CLIENT_META,
      documentStore,
      attachmentStorage,
    );
    const downloaded = await downloadClinicalDocumentPdf(
      clinic.scope,
      doctor,
      document.id,
      CLIENT_META,
      documentStore,
    );
    return { id: document.id, pdf: downloaded.bytes };
  }

  it("embeds only the chosen images, in the report's order, with their captions", async () => {
    const { encounterId, recordId } = await newRecord();
    const [first, second, third] = await addImages(recordId, 3);
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("three images expected");
    }
    await arrangeReportImages(
      clinic.scope,
      doctor,
      recordId,
      {
        images: [
          { id: third.id, caption: "Vesicula biliar", includeInReport: true },
          { id: first.id, caption: "Corte fora do laudo", includeInReport: false },
          { id: second.id, caption: "Rim direito", includeInReport: true },
        ],
      },
      CLIENT_META,
    );

    const { id, pdf } = await issueReport(encounterId);

    expect(await embeddedImageCount(pdf)).toBe(2);
    const text = await extractPdfRawStreamText(pdf);
    expect(text).toContain("IMAGENS DO EXAME");
    expect(text).toContain("Figura 1 - Vesicula biliar");
    expect(text).toContain("Figura 2 - Rim direito");
    expect(text).not.toContain("Corte fora do laudo");
    const [audit] = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "DOCUMENT_CREATED"), eq(auditLogs.resourceId, id)));
    expect(audit?.metadata).toMatchObject({ reportImageCount: 2 });
  });

  it("issues a laudo without images as before", async () => {
    const { encounterId } = await newRecord();

    const { pdf } = await issueReport(encounterId);

    expect(await embeddedImageCount(pdf)).toBe(0);
    expect(await extractPdfRawStreamText(pdf)).not.toContain("IMAGENS DO EXAME");
  });

  it("never embeds more than the PDF limit, even if more rows are marked", async () => {
    const { encounterId, recordId } = await newRecord();
    const images = await addImages(recordId, MAX_REPORT_PDF_IMAGES + 2);
    expect(images.filter((image) => image.includeInReport)).toHaveLength(MAX_REPORT_PDF_IMAGES);
    await databases.owner
      .update(clinicalRecordImages)
      .set({ includeInReport: true })
      .where(
        inArray(
          clinicalRecordImages.id,
          images.map((image) => image.id),
        ),
      );

    const { pdf } = await issueReport(encounterId);

    expect(await embeddedImageCount(pdf)).toBe(MAX_REPORT_PDF_IMAGES);
  });

  it("waits for a change of the chosen images in flight and embeds the committed choice (review N11)", async () => {
    const { encounterId, recordId } = await newRecord();
    const [first] = await addImages(recordId, 2);
    if (first === undefined) {
      throw new Error("two images expected");
    }

    let issuedPdf: Uint8Array | undefined;
    const [outcome] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: async (tx) => {
        await lockClinicalRecord(tx, recordId);
        await tx
          .update(clinicalRecordImages)
          .set({ includeInReport: false })
          .where(eq(clinicalRecordImages.id, first.id));
      },
      racers: [
        async () => {
          issuedPdf = (await issueReport(encounterId)).pdf;
        },
      ],
    });

    fulfilledValue(outcome);
    if (issuedPdf === undefined) {
      throw new Error("a PDF expected");
    }
    expect(await embeddedImageCount(issuedPdf)).toBe(1);
  });
});
