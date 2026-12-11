import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachments, auditLogs } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  AttachmentNotFoundError,
  AttachmentPatientNotFoundError,
  AttachmentTooLargeError,
  AttachmentUnsupportedMediaTypeError,
  downloadAttachment,
  listAttachments,
  LocalFilesystemAttachmentStorage,
  MAX_ATTACHMENT_SIZE_BYTES,
  uploadAttachment,
} from "./attachment-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-attachment-service",
};
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("Attachment service: storage, RBAC and clinic isolation", () => {
  let databases: TestDatabases;
  let storageDir: string;
  let storage: LocalFilesystemAttachmentStorage;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let doctorOfA: AuthActor;
  let doctorOfB: AuthActor;

  function uploadImage(clinic: TestClinic, actor: AuthActor, patientId: string) {
    return uploadAttachment(
      clinic.scope,
      actor,
      { patientId, fileName: "exame.png", mimeType: "image/png", data: PNG_BYTES },
      CLIENT_META,
      storage,
    );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-attachment-service-"));
    storage = new LocalFilesystemAttachmentStorage(storageDir, "test-attachments");
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    doctorOfA = doctorActor(graphA);
    doctorOfB = doctorActor(await clinicB.fixtures.encounterGraph());
  });

  afterAll(async () => {
    await databases.end();
    await rm(storageDir, { recursive: true, force: true });
  });

  it("uploads, lists, and downloads ultrasound attachments with SHA-256 verification and RBAC", async () => {
    const { scope } = clinicA;
    const { patientId, encounterId } = graphA;
    const secretary = secretaryActor(await clinicA.fixtures.user());
    const samplePng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

    // SECRETARY is denied upload
    await expect(
      uploadAttachment(
        scope,
        secretary,
        {
          patientId,
          encounterId,
          category: "ULTRASOUND_IMAGE",
          fileName: "us-abdome.png",
          mimeType: "image/png",
          data: samplePng,
        },
        CLIENT_META,
        storage,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Unsupported MIME type rejected
    await expect(
      uploadAttachment(
        scope,
        doctorOfA,
        {
          patientId,
          encounterId,
          fileName: "script.exe",
          mimeType: "application/x-msdownload",
          data: samplePng,
        },
        CLIENT_META,
        storage,
      ),
    ).rejects.toBeInstanceOf(AttachmentUnsupportedMediaTypeError);

    // Oversized payload rejected (> 15 MB)
    await expect(
      uploadAttachment(
        scope,
        doctorOfA,
        {
          patientId,
          encounterId,
          fileName: "huge.png",
          mimeType: "image/png",
          data: new Uint8Array(MAX_ATTACHMENT_SIZE_BYTES + 1),
        },
        CLIENT_META,
        storage,
      ),
    ).rejects.toBeInstanceOf(AttachmentTooLargeError);

    // Valid DOCTOR upload succeeds
    const uploaded = await uploadAttachment(
      scope,
      doctorOfA,
      {
        patientId,
        encounterId,
        category: "ULTRASOUND_IMAGE",
        fileName: "../evil/us-abdome-01.png",
        mimeType: "image/png",
        data: samplePng,
      },
      CLIENT_META,
      storage,
    );

    expect(uploaded.sha256Checksum).toHaveLength(64);
    expect(uploaded.fileName).toBe("us-abdome-01.png");
    expect(uploaded.storageKey).not.toContain("..");

    const listed = await listAttachments(scope, doctorOfA, { patientId, encounterId }, CLIENT_META);
    expect(listed.some((item) => item.id === uploaded.id)).toBe(true);

    const downloaded = await downloadAttachment(
      scope,
      doctorOfA,
      uploaded.id,
      CLIENT_META,
      storage,
    );
    expect(Buffer.from(downloaded.data).equals(Buffer.from(samplePng))).toBe(true);

    // SECRETARY denied download
    await expect(
      downloadAttachment(scope, secretary, uploaded.id, CLIENT_META, storage),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("stores a new attachment under its clinic's key prefix and serves it to that clinic", async () => {
    const uploaded = await uploadImage(clinicA, doctorOfA, graphA.patientId);

    expect(uploaded.storageKey).toBe(
      `clinics/${clinicA.clinicId}/ultrasound_image/${uploaded.id}.png`,
    );
    const downloaded = await downloadAttachment(
      clinicA.scope,
      doctorOfA,
      uploaded.id,
      CLIENT_META,
      storage,
    );
    expect(Buffer.from(downloaded.data).equals(Buffer.from(PNG_BYTES))).toBe(true);
  });

  it("cannot be downloaded or listed from another clinic, even knowing its id, and leaves no read audit there", async () => {
    const uploaded = await uploadImage(clinicA, doctorOfA, graphA.patientId);

    await expect(
      downloadAttachment(clinicB.scope, doctorOfB, uploaded.id, CLIENT_META, storage),
    ).rejects.toBeInstanceOf(AttachmentNotFoundError);
    await expect(
      listAttachments(clinicB.scope, doctorOfB, { patientId: graphA.patientId }, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    const downloads = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, uploaded.id));
    expect(downloads).toHaveLength(1); // only ATTACHMENT_UPLOADED, in clinic A
  });

  it("refuses to attach a file to another clinic's patient and stores nothing", async () => {
    await expect(uploadImage(clinicB, doctorOfB, graphA.patientId)).rejects.toBeInstanceOf(
      AttachmentPatientNotFoundError,
    );

    const rows = await databases.owner
      .select({ id: attachments.id })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicB.clinicId));
    expect(rows).toEqual([]);
  });
});
