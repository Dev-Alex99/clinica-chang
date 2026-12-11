import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinicalDocuments, encounters } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createClinicalDocument } from "./document-service";
import { issuePrescriptions } from "./prescription-batch-issuance";

const CLIENT_META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-issuance-chart" };

/**
 * Review N5: the chart is opened in the transaction that issues, so access cannot lapse between
 * the check and the write. An encounter handed to another doctor while the issuance runs is seen
 * by it, and the issuance is refused instead of written on a chart its author no longer holds.
 */
describe("document issuance opens the chart in its own transaction (review N5)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let colleagueProfessionalId: string;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    colleagueProfessionalId = (await clinic.fixtures.professional({ councilType: "CRM" })).professionalId;
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-issuance-chart-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  /** A patient whose only encounter today is the doctor's. */
  async function consultation(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    return { patientId, encounterId };
  }

  /** Runs `issue` while another transaction hands the encounter to a colleague, then commits it. */
  async function issueWhileReassigned(encounterId: string, issue: () => Promise<unknown>): Promise<unknown> {
    let outcome: Promise<unknown> = Promise.resolve(null);
    await clinic.scope.run(async (tx) => {
      await tx.update(encounters).set({ professionalId: colleagueProfessionalId }).where(eq(encounters.id, encounterId));
      const holder = await backendPid(tx);
      outcome = issue().then(
        () => null,
        (error: unknown) => error,
      );
      await waitUntilBlockedBehind(databases.owner, holder, 1);
    });
    return outcome;
  }

  async function documentCount(encounterId: string): Promise<number> {
    const rows = await databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
    return rows.length;
  }

  it("refuses a certificate on an encounter reassigned while it was being issued", async () => {
    const { encounterId } = await consultation();

    const error = await issueWhileReassigned(encounterId, () =>
      createClinicalDocument(
        clinic.scope,
        doctor,
        {
          idempotencyKey: randomUUID(),
          encounterId,
          documentType: "MEDICAL_CERTIFICATE",
          certificateKind: "COMPARECIMENTO",
          body: "Compareceu à consulta.",
        },
        CLIENT_META,
        documentStore,
      ),
    );

    expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(await documentCount(encounterId)).toBe(0);
  });

  it("refuses a grouped prescription on an encounter reassigned while it was being issued", async () => {
    const { patientId, encounterId } = await consultation();

    const error = await issueWhileReassigned(encounterId, () =>
      issuePrescriptions(
        clinic.scope,
        doctor,
        {
          idempotencyKey: randomUUID(),
          encounterId,
          patientId,
          body: "",
          items: [{ medication: "Dipirona Sódica 500 mg (comprimido)", addToActiveMedications: false }],
        },
        CLIENT_META,
        documentStore,
      ),
    );

    expect(error).toBeInstanceOf(ChartAccessReasonRequiredError);
    expect(await documentCount(encounterId)).toBe(0);
  });
});
