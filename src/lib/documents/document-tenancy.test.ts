import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinicalDocumentFiles, clinicalDocuments, clinics, patients } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  ClinicalDocumentNotFoundError,
  createClinicalDocument,
  DocumentEncounterNotFoundError,
  downloadClinicalDocumentPdf,
  listClinicalDocuments,
  revokeClinicalDocument,
} from "./document-service";
import {
  createDocumentShareLink,
  DocumentShareGoneError,
  downloadSharedDocumentPdf,
  getPublicDocumentShareMeta,
} from "./share-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-document-tenancy",
};

describe("Clinical documents stay inside their clinic", () => {
  let databases: TestDatabases;
  let storageDir: string;
  let store: LocalFilesystemObjectStore;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let graphB: EncounterGraph;

  function certificateInput(graph: EncounterGraph) {
    return {
      encounterId: graph.encounterId,
      patientId: graph.patientId,
      documentType: "MEDICAL_CERTIFICATE" as const,
      certificateKind: "COMPARECIMENTO" as const,
      body: "Compareceu à consulta.",
      releasedForReception: false,
    };
  }

  async function issueIn(clinic: TestClinic, graph: EncounterGraph) {
    return createClinicalDocument(
      clinic.scope,
      doctorActor(graph),
      certificateInput(graph),
      CLIENT_META,
      store,
    );
  }

  async function prefixOf(clinic: TestClinic): Promise<string> {
    const [row] = await databases.owner
      .select({ prefix: clinics.verificationPrefix })
      .from(clinics)
      .where(eq(clinics.id, clinic.clinicId));
    if (row === undefined) throw new Error("clinic missing");
    return row.prefix;
  }

  async function cpfLast4Of(patientId: string): Promise<string> {
    const [row] = await databases.owner
      .select({ cpf: patients.cpf })
      .from(patients)
      .where(eq(patients.id, patientId));
    return (row?.cpf ?? "").slice(-4);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-document-tenancy-"));
    store = new LocalFilesystemObjectStore(storageDir, "test-documents");
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    graphB = await clinicB.fixtures.encounterGraph();
  });

  afterAll(async () => {
    await databases.end();
    await rm(storageDir, { recursive: true, force: true });
  });

  it("prints the issuing clinic's prefix on the verification code and stores the PDF under its key prefix", async () => {
    const document = await issueIn(clinicB, graphB);

    const prefix = await prefixOf(clinicB);
    expect(document.verificationCode).toMatch(
      new RegExp(`^${prefix}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$`),
    );
    const [file] = await databases.owner
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.documentId, document.id));
    expect(file?.storageKey).toBe(
      `clinics/${clinicB.clinicId}/documents/${document.id}/issued.pdf`,
    );
  });

  it("refuses to issue a document on another clinic's encounter and creates nothing", async () => {
    const before = await databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, graphA.encounterId));

    await expect(
      createClinicalDocument(
        clinicB.scope,
        doctorActor(graphB),
        certificateInput(graphA),
        CLIENT_META,
        store,
      ),
    ).rejects.toBeInstanceOf(DocumentEncounterNotFoundError);

    const after = await databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, graphA.encounterId));
    expect(after).toHaveLength(before.length);
  });

  it("answers NotFound to another clinic's document on download and revoke, and leaves it untouched", async () => {
    const documentOfA = await issueIn(clinicA, graphA);
    const doctorOfB = doctorActor(graphB);

    await expect(
      downloadClinicalDocumentPdf(clinicB.scope, doctorOfB, documentOfA.id, CLIENT_META, store),
    ).rejects.toBeInstanceOf(ClinicalDocumentNotFoundError);
    await expect(
      revokeClinicalDocument(
        clinicB.scope,
        doctorOfB,
        documentOfA.id,
        { reason: "Emitido por engano." },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ClinicalDocumentNotFoundError);
    await expect(
      createDocumentShareLink(clinicB.scope, doctorOfB, documentOfA.id, {}, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalDocumentNotFoundError);

    await expect(
      listClinicalDocuments(clinicB.scope, doctorOfB, { patientId: graphA.patientId }, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    expect(
      await listClinicalDocuments(
        clinicB.scope,
        doctorOfB,
        { encounterId: graphA.encounterId },
        CLIENT_META,
      ),
    ).toEqual([]);
    const [row] = await databases.owner
      .select({ revokedAt: clinicalDocuments.revokedAt })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.id, documentOfA.id));
    expect(row?.revokedAt).toBeNull();
  });

  it("opens a shared link in its own clinic only, whatever clinic the caller may be in", async () => {
    const documentOfA = await issueIn(clinicA, graphA);
    const share = await createDocumentShareLink(
      clinicA.scope,
      doctorActor(graphA),
      documentOfA.id,
      {},
      CLIENT_META,
    );

    const meta = await getPublicDocumentShareMeta(share.token, databases.app);
    expect(meta.documentType).toBe("MEDICAL_CERTIFICATE");
    const downloaded = await downloadSharedDocumentPdf(
      share.token,
      await cpfLast4Of(graphA.patientId),
      CLIENT_META,
      store,
      databases.app,
    );
    expect(downloaded.filename).toContain(documentOfA.verificationCode);

    const located = await locateTenantScope("shareToken", "0".repeat(64), databases.app);
    expect(located).toBeNull();
  });

  it("locates the clinic of a printed verification code, and nothing for unknown codes", async () => {
    const documentOfB = await issueIn(clinicB, graphB);

    const located = await locateTenantScope(
      "verificationCode",
      documentOfB.verificationCode,
      databases.app,
    );
    expect(located?.clinicId).toBe(clinicB.clinicId);
    expect(
      await locateTenantScope("verificationCode", "ZZ-0000-0000-0000", databases.app),
    ).toBeNull();
  });

  it("treats the links and codes of a suspended clinic as unknown", async () => {
    const suspended = await createTestClinic(databases);
    const graph = await suspended.fixtures.encounterGraph();
    const document = await issueIn(suspended, graph);
    const share = await createDocumentShareLink(
      suspended.scope,
      doctorActor(graph),
      document.id,
      {},
      CLIENT_META,
    );
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, suspended.clinicId));

    await expect(getPublicDocumentShareMeta(share.token, databases.app)).rejects.toBeInstanceOf(
      DocumentShareGoneError,
    );
    await expect(
      downloadSharedDocumentPdf(
        share.token,
        await cpfLast4Of(graph.patientId),
        CLIENT_META,
        store,
        databases.app,
      ),
    ).rejects.toBeInstanceOf(DocumentShareGoneError);
    expect(
      await locateTenantScope("verificationCode", document.verificationCode, databases.app),
    ).toBeNull();
  });
});
