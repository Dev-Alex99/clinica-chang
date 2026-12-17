import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, inject } from "vitest";
import { asPlatformDb } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, clinicalDocuments, patients } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { DocumentInputChangedError } from "./document-errors";
import { createClinicalDocument } from "./document-service";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import { issuePrescriptions } from "./prescription-batch-issuance";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-issuance-pdf-outside-transaction",
};

/** What the database looked like while a PDF was being written, right after its render. */
interface DuringPdfWrite {
  readonly busyConnections: number;
  readonly encounterLockable: boolean;
  readonly issuanceKeyFree: boolean;
}

/**
 * Ticket 04: the PDF is rendered and written with no connection of the pool taken and no lock
 * held, so a slow render (a laudo with many images) neither starves the pool nor outlives
 * `idle_in_transaction_session_timeout`. The store write right after the render is where the
 * test looks: it runs in the same step as the render, between the two short transactions.
 */
describe("document issuance renders its PDF outside any transaction", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let tempDir: string;
  let issuingPool: Pool;
  let scope: TenantScope;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-pdf-outside-tx-"));
    // A pool of its own, so its busy connections are only the issuance's.
    issuingPool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      max: 4,
      options: "-c role=clinica_chang_app",
    });
    scope = createTenantScope(clinic.clinicId, asPlatformDb(drizzle(issuingPool, { schema })));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await issuingPool.end();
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

  /** Whether another session could lock the encounter and the key right now. */
  async function probeLocks(encounterId: string, idempotencyKey: string) {
    return databases.owner.transaction(async (tx) => {
      const encounterLock = await tx.execute(
        sql`SELECT id FROM encounters WHERE id = ${encounterId} FOR UPDATE SKIP LOCKED`,
      );
      const keyLock = await tx.execute<{ free: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`document-issuance:${clinic.clinicId}:${idempotencyKey}`}, 0)) AS free`,
      );
      return {
        encounterLockable: encounterLock.rows.length === 1,
        issuanceKeyFree: keyLock.rows[0]?.free === true,
      };
    });
  }

  /** A document store whose writes record the database's state before writing. */
  function observingStore(
    encounterId: string,
    idempotencyKey: string,
    duringWrite: () => Promise<void> = async () => undefined,
  ) {
    const observed: DuringPdfWrite[] = [];
    const inner = new LocalFilesystemObjectStore(join(tempDir, randomUUID()), "test-documents");
    const store: ImmutableObjectStore = {
      bucketName: inner.bucketName,
      get: (key) => inner.get(key),
      async putImmutable(key, bytes, contentType) {
        const busyConnections = issuingPool.totalCount - issuingPool.idleCount;
        observed.push({ busyConnections, ...(await probeLocks(encounterId, idempotencyKey)) });
        await duringWrite();
        await inner.putImmutable(key, bytes, contentType);
      },
    };
    return { store, observed };
  }

  it("writes a document's PDF with no connection taken and no lock held, then commits row and audit together", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();
    const { store, observed } = observingStore(encounterId, idempotencyKey);

    const document = await createClinicalDocument(
      scope,
      doctor,
      {
        idempotencyKey,
        encounterId,
        documentType: "MEDICAL_CERTIFICATE",
        certificateKind: "COMPARECIMENTO",
        body: "Compareceu à consulta.",
      },
      CLIENT_META,
      store,
    );

    expect(observed).toEqual([
      { busyConnections: 0, encounterLockable: true, issuanceKeyFree: true },
    ]);
    const audits = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, document.id));
    expect(audits.map((row) => row.action)).toEqual(["DOCUMENT_CREATED"]);
  });

  it("writes every grouped prescription's PDF outside the transaction too", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();
    const { store, observed } = observingStore(encounterId, idempotencyKey);

    const documents = await issuePrescriptions(
      scope,
      doctor,
      {
        idempotencyKey,
        encounterId,
        body: "Uso conforme orientação.",
        items: [{ medication: "Loratadina 10 mg", frequency: "1x ao dia" }],
      },
      CLIENT_META,
      store,
    );

    expect(documents).toHaveLength(1);
    expect(observed).toEqual(
      observed.map(() => ({ busyConnections: 0, encounterLockable: true, issuanceKeyFree: true })),
    );
    const rows = await databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
    expect(rows).toHaveLength(documents.length);
  });

  it("refuses (409) a document whose printed data changed during its render, and issues on retry", async () => {
    const encounterId = await newEncounter();
    const idempotencyKey = randomUUID();
    let renames = 0;
    const { store } = observingStore(encounterId, idempotencyKey, async () => {
      renames += 1;
      if (renames === 1) {
        await databases.owner
          .update(patients)
          .set({ socialName: "Nome social atualizado na recepção" })
          .where(eq(patients.id, graph.patientId));
      }
    });
    const issue = () =>
      createClinicalDocument(
        scope,
        doctor,
        {
          idempotencyKey,
          encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          certificateKind: "COMPARECIMENTO",
          body: "Compareceu à consulta.",
        },
        CLIENT_META,
        store,
      );
    const documentsOf = () =>
      databases.owner
        .select({ id: clinicalDocuments.id })
        .from(clinicalDocuments)
        .where(eq(clinicalDocuments.encounterId, encounterId));

    await expect(issue()).rejects.toBeInstanceOf(DocumentInputChangedError);
    expect(await documentsOf()).toHaveLength(0);

    const document = await issue();
    expect(await documentsOf()).toEqual([{ id: document.id }]);
  });
});
