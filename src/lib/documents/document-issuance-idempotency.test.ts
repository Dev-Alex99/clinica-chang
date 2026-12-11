import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinicalDocuments } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { IssuanceRequestConflictError, lockIssuanceRequest } from "./document-issuance-requests";
import { createClinicalDocument } from "./document-service";

const CLIENT_META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-issuance-idempotency" };

describe("POST /api/v1/documents idempotency (review I1)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-issuance-key-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  async function newEncounter(): Promise<string> {
    return clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
  }

  function issueCertificate(encounterId: string, idempotencyKey: string, body = "Compareceu à consulta.") {
    return createClinicalDocument(
      clinic.scope,
      doctor,
      { idempotencyKey, encounterId, documentType: "MEDICAL_CERTIFICATE", certificateKind: "COMPARECIMENTO", body },
      CLIENT_META,
      documentStore,
    );
  }

  async function documentCount(encounterId: string): Promise<number> {
    const rows = await databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
    return rows.length;
  }

  it("answers a repeated request with the document it already issued", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();

    const first = await issueCertificate(encounterId, idempotencyKey);
    const second = await issueCertificate(encounterId, idempotencyKey);

    expect(second.id).toBe(first.id);
    expect(await documentCount(encounterId)).toBe(1);
  });

  it("issues once when two requests with the same key arrive together", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();
    let racers: Promise<unknown>[] = [];

    await clinic.scope.run(async (tx) => {
      await lockIssuanceRequest(tx, idempotencyKey);
      racers = [1, 2].map(() =>
        issueCertificate(encounterId, idempotencyKey).then(
          (document) => document.id,
          (error: unknown) => error,
        ),
      );
      await waitUntilBlockedBehind(databases.owner, await backendPid(tx), 2);
    });
    const [a, b] = await Promise.all(racers);

    expect(typeof a).toBe("string");
    expect(b).toBe(a);
    expect(await documentCount(encounterId)).toBe(1);
  });

  it("refuses the same key with another document (409)", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();
    await issueCertificate(encounterId, idempotencyKey);

    await expect(issueCertificate(encounterId, idempotencyKey, "Outro conteúdo.")).rejects.toBeInstanceOf(
      IssuanceRequestConflictError,
    );
    expect(await documentCount(encounterId)).toBe(1);
  });

  it("issues two documents for two different keys", async () => {
    const encounterId = await newEncounter();

    await issueCertificate(encounterId, randomUUID());
    await issueCertificate(encounterId, randomUUID());

    expect(await documentCount(encounterId)).toBe(2);
  });
});
