import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockClinicalRecord } from "@/db/row-locks";
import { attachments, auditLogs, clinicalRecordImages, clinicalRecords } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { LocalFilesystemAttachmentStorage } from "@/lib/attachments/attachment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ClinicalRecordImmutableError, ClinicalRecordNotFoundError } from "@/lib/clinical/clinical-errors";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { REPORT_TEST_JPEG, REPORT_TEST_PNG } from "@/test/fixtures/report-images";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ReportImagesChangedError, ReportImageValidationError } from "./report-image-errors";
import { MAX_REPORT_PDF_IMAGES, REPORT_IMAGE_MAX_BYTES } from "./report-image-schemas";
import type { ReportImageDto, ReportImageUpload } from "./report-image-schemas";
import { addReportImages, arrangeReportImages, listReportImages } from "./report-images-service";

const CLIENT_META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-report-images" };
const FROZEN = "42501";

function pgErrorCode(error: unknown): string | undefined {
  const cause = error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

function jpeg(name: string): ReportImageUpload {
  return { fileName: name, mimeType: "image/jpeg", data: REPORT_TEST_JPEG };
}

function arrangement(images: readonly ReportImageDto[]) {
  return images.map((image) => ({ id: image.id, caption: image.caption, includeInReport: image.includeInReport }));
}

describe("Images of the ultrasound report (spec 04, D8; ticket 19)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let secretary: AuthActor;
  let tempDir: string;
  let storage: LocalFilesystemAttachmentStorage;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-report-images-"));
    storage = new LocalFilesystemAttachmentStorage(tempDir, "test-report-images");
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  /** A draft record of a new patient, in today's encounter with the graph's doctor. */
  async function newDraftRecord(): Promise<string> {
    const patientId = await clinic.fixtures.patient();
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
        schemaVersion: "ultrasound_v2",
      }),
    );
    return id;
  }

  const signed = { status: "SIGNED", signedAt: new Date(), contentHash: randomBytes(32).toString("hex") } as const;

  async function sign(recordId: string): Promise<void> {
    await clinic.scope.run((tx) => tx.update(clinicalRecords).set(signed).where(eq(clinicalRecords.id, recordId)));
  }

  function add(recordId: string, files: readonly ReportImageUpload[]) {
    return addReportImages(clinic.scope, doctor, recordId, files, CLIENT_META, storage);
  }

  function list(recordId: string) {
    return listReportImages(clinic.scope, doctor, recordId, CLIENT_META);
  }

  async function auditActions(resourceIds: readonly string[]): Promise<string[]> {
    const rows = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(inArray(auditLogs.resourceId, [...resourceIds]));
    return rows.map((row) => row.action);
  }

  it("adds several images at once, in order after the existing ones, and audits each one", async () => {
    const recordId = await newDraftRecord();

    const first = await add(recordId, [jpeg("corte-1.jpg"), { fileName: "corte-2.png", mimeType: "image/png", data: REPORT_TEST_PNG }]);
    const second = await add(recordId, [jpeg("corte-3.jpg")]);

    expect(first.map((image) => [image.fileName, image.position])).toEqual([
      ["corte-1.jpg", 1],
      ["corte-2.png", 2],
    ]);
    expect(second.map((image) => image.position)).toEqual([3]);
    const listed = await list(recordId);
    expect(listed.frozen).toBe(false);
    expect(listed.maxReportImages).toBe(MAX_REPORT_PDF_IMAGES);
    expect(listed.images.map((image) => image.fileName)).toEqual(["corte-1.jpg", "corte-2.png", "corte-3.jpg"]);
    // Chosen for the PDF by default while the PDF has room.
    expect(listed.images.every((image) => image.includeInReport)).toBe(true);
    expect(await auditActions(listed.images.map((image) => image.id))).toEqual([
      "CLINICAL_RECORD_IMAGE_ADDED",
      "CLINICAL_RECORD_IMAGE_ADDED",
      "CLINICAL_RECORD_IMAGE_ADDED",
    ]);
  });

  it("refuses a file that is not a JPEG or PNG image, or one over the size limit, storing nothing", async () => {
    const recordId = await newDraftRecord();

    await expect(add(recordId, [{ fileName: "laudo.pdf", mimeType: "application/pdf", data: REPORT_TEST_JPEG }])).rejects.toMatchObject({
      code: "REPORT_IMAGE_INVALID",
    });
    await expect(add(recordId, [{ fileName: "falso.jpg", mimeType: "image/jpeg", data: REPORT_TEST_PNG }])).rejects.toBeInstanceOf(
      ReportImageValidationError,
    );
    const oversized = new Uint8Array(REPORT_IMAGE_MAX_BYTES + 1);
    oversized.set(REPORT_TEST_JPEG);
    await expect(add(recordId, [jpeg("ok.jpg"), { ...jpeg("grande.jpg"), data: oversized }])).rejects.toMatchObject({
      code: "REPORT_IMAGE_LIMIT",
    });
    expect((await list(recordId)).images).toEqual([]);
  });

  it("stores an image without its EXIF, whatever the browser sent (review N15)", async () => {
    const recordId = await newDraftRecord();
    const exifPayload = Buffer.from("Exif\0\0GPS -12.97 -38.50");
    const exif = Uint8Array.from([0xff, 0xe1, 0, exifPayload.length + 2, ...exifPayload]);
    // SOI, APP0 (JFIF, 18 bytes with its marker), then the EXIF segment, then the rest of the image.
    const withExif = Uint8Array.from([...REPORT_TEST_JPEG.subarray(0, 20), ...exif, ...REPORT_TEST_JPEG.subarray(20)]);

    const [image] = await add(recordId, [{ fileName: "celular.jpg", mimeType: "image/jpeg", data: withExif }]);

    expect(image?.sizeBytes).toBe(REPORT_TEST_JPEG.byteLength);
    const [stored] = await databases.owner
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.id, image?.attachmentId ?? ""));
    expect(Buffer.from(await storage.getObject(stored?.storageKey ?? ""))).toEqual(Buffer.from(REPORT_TEST_JPEG));
  });

  it("reorders, captions and chooses the images for the PDF, audited, and refuses more than the PDF limit", async () => {
    const recordId = await newDraftRecord();
    const [a, b, c] = await add(recordId, [jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
    if (a === undefined || b === undefined || c === undefined) {
      throw new Error("three images expected");
    }

    const arranged = await arrangeReportImages(
      clinic.scope,
      doctor,
      recordId,
      {
        images: [
          { id: c.id, caption: "Fígado, corte longitudinal", includeInReport: true },
          { id: a.id, caption: "  ", includeInReport: false },
          { id: b.id, caption: null, includeInReport: true },
        ],
      },
      CLIENT_META,
    );

    expect(arranged.images.map((image) => [image.id, image.position, image.caption, image.includeInReport])).toEqual([
      [c.id, 1, "Fígado, corte longitudinal", true],
      [a.id, 2, null, false],
      [b.id, 3, null, true],
    ]);
    const [audit] = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "CLINICAL_RECORD_IMAGES_REORDERED"), eq(auditLogs.resourceId, recordId)));
    expect(audit?.metadata).toMatchObject({ imageCount: 3, includedCount: 2 });
    // No clinical text in the audit.
    expect(JSON.stringify(audit?.metadata)).not.toContain("Fígado");

    const many = await add(recordId, Array.from({ length: MAX_REPORT_PDF_IMAGES }, (_, index) => jpeg(`n${String(index)}.jpg`)));
    const all = [...arranged.images, ...many].map((image) => ({ id: image.id, caption: null, includeInReport: true }));
    await expect(arrangeReportImages(clinic.scope, doctor, recordId, { images: all }, CLIENT_META)).rejects.toMatchObject({
      name: "ZodError",
    });
  });

  it("answers 409 to an arrangement that misses an image added meanwhile", async () => {
    const recordId = await newDraftRecord();
    const loaded = await add(recordId, [jpeg("a.jpg")]);
    await add(recordId, [jpeg("b.jpg")]);

    await expect(
      arrangeReportImages(clinic.scope, doctor, recordId, { images: arrangement(loaded) }, CLIENT_META),
    ).rejects.toBeInstanceOf(ReportImagesChangedError);
  });

  it("freezes the images with the signature: 409 in the service and refused by the database for the app role", async () => {
    const recordId = await newDraftRecord();
    const images = await add(recordId, [jpeg("a.jpg"), jpeg("b.jpg")]);
    await sign(recordId);

    expect((await list(recordId)).frozen).toBe(true);
    await expect(add(recordId, [jpeg("c.jpg")])).rejects.toBeInstanceOf(ClinicalRecordImmutableError);
    await expect(
      arrangeReportImages(clinic.scope, doctor, recordId, { images: arrangement([...images].reverse()) }, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalRecordImmutableError);

    const [first] = images;
    if (first === undefined) {
      throw new Error("image expected");
    }
    const attempts = [
      () => clinic.scope.run((tx) => tx.update(clinicalRecordImages).set({ position: 9 }).where(eq(clinicalRecordImages.id, first.id))),
      () => clinic.scope.run((tx) => tx.update(clinicalRecordImages).set({ caption: "Outra" }).where(eq(clinicalRecordImages.id, first.id))),
      () =>
        clinic.scope.run((tx) => tx.update(clinicalRecordImages).set({ includeInReport: false }).where(eq(clinicalRecordImages.id, first.id))),
    ];
    for (const attempt of attempts) {
      const error: unknown = await attempt().then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(pgErrorCode(error)).toBe(FROZEN);
    }
  });

  it("is the record's doctor's: the secretary is refused and another clinic's record is not found", async () => {
    const recordId = await newDraftRecord();
    await add(recordId, [jpeg("a.jpg")]);

    await expect(listReportImages(clinic.scope, secretary, recordId, CLIENT_META)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(addReportImages(clinic.scope, secretary, recordId, [jpeg("b.jpg")], CLIENT_META, storage)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    const otherClinic = await createTestClinic(databases);
    await expect(listReportImages(otherClinic.scope, doctor, recordId, CLIENT_META)).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
  });

  describe("races (raceBehindLock)", () => {
    it("numbers two simultaneous first uploads one after the other", async () => {
      const recordId = await newDraftRecord();

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockClinicalRecord(tx, recordId),
        racers: [() => add(recordId, [jpeg("a.jpg"), jpeg("b.jpg")]), () => add(recordId, [jpeg("c.jpg")])],
      });

      expect(outcomes.map((outcome) => fulfilledValue(outcome))).toEqual([
        [expect.objectContaining({ fileName: "a.jpg", position: 1 }), expect.objectContaining({ fileName: "b.jpg", position: 2 })],
        [expect.objectContaining({ fileName: "c.jpg", position: 3 })],
      ]);
    });

    it("leaves no duplicate position after two simultaneous reorderings", async () => {
      const recordId = await newDraftRecord();
      const images = await add(recordId, [jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]);
      const reversed = arrangement([...images].reverse());
      const rotated = arrangement([...images.slice(1), ...images.slice(0, 1)]);

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: (tx) => lockClinicalRecord(tx, recordId),
        racers: [
          () => arrangeReportImages(clinic.scope, doctor, recordId, { images: reversed }, CLIENT_META),
          () => arrangeReportImages(clinic.scope, doctor, recordId, { images: rotated }, CLIENT_META),
        ],
      });

      expect(outcomes.every((outcome) => outcome.status === "fulfilled")).toBe(true);
      const final = (await list(recordId)).images;
      expect(final.map((image) => image.position)).toEqual([1, 2, 3]);
      expect(final.map((image) => image.id)).toEqual(rotated.map((image) => image.id));
    });

    it("refuses with 409 an upload or a reordering racing the signature", async () => {
      const recordId = await newDraftRecord();
      const images = await add(recordId, [jpeg("a.jpg"), jpeg("b.jpg")]);

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        hold: async (tx) => {
          await lockClinicalRecord(tx, recordId);
          await tx.update(clinicalRecords).set(signed).where(eq(clinicalRecords.id, recordId));
        },
        racers: [
          () => add(recordId, [jpeg("c.jpg")]),
          () => arrangeReportImages(clinic.scope, doctor, recordId, { images: arrangement([...images].reverse()) }, CLIENT_META),
        ],
      });

      expect(outcomes.map((outcome) => rejectionReason(outcome))).toEqual([
        expect.any(ClinicalRecordImmutableError),
        expect.any(ClinicalRecordImmutableError),
      ]);
      expect((await list(recordId)).images.map((image) => image.fileName)).toEqual(["a.jpg", "b.jpg"]);
    });
  });
});
