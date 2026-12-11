import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinicalDocuments, patientAllergies } from "@/db/schema";
import type { AllergyStatus, AllergyVerification } from "@/db/schema/enums";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { lockIssuanceRequest } from "./document-issuance-requests";
import { AnaphylaxisPlanWithoutConfirmedAllergiesError } from "./anaphylaxis-action-plan";
import { createClinicalDocument, downloadClinicalDocumentPdf } from "./document-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-anaphylaxis-plan",
};
const RESCUE = "Adrenalina autoinjetora 0,15 mg IM na face externa da coxa.";

describe("Plano de Ação de Anafilaxia (spec 04, D7; ticket 13)", () => {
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
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-anaphylaxis-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  /** A new patient in consultation with the graph's doctor. */
  async function newPatientEncounter(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });
    return { patientId, encounterId };
  }

  async function addAllergy(
    patientId: string,
    substance: string,
    verification: AllergyVerification,
    status: AllergyStatus = "ACTIVE",
  ): Promise<string> {
    const [row] = await clinic.scope.run((tx) =>
      tx
        .insert(patientAllergies)
        .values({
          patientId,
          category: "FOOD",
          substance,
          severity: "SEVERE",
          status,
          verification,
          recordedBy: graph.professionalId,
        })
        .returning({ id: patientAllergies.id }),
    );
    if (row === undefined) {
      throw new Error("allergy insert returned no row");
    }
    return row.id;
  }

  function issuePlan(actor: AuthActor, encounterId: string, idempotencyKey: string) {
    return createClinicalDocument(
      clinic.scope,
      actor,
      {
        idempotencyKey,
        encounterId,
        documentType: "ANAPHYLAXIS_ACTION_PLAN",
        rescueMedication: RESCUE,
      },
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

  it("lists only the confirmed active allergies, the signs, the rescue medication and SAMU 192", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Amendoim", "CONFIRMED");
    await addAllergy(patientId, "Leite de vaca", "CONFIRMED");
    await addAllergy(patientId, "Camarão", "SUSPECTED");
    await addAllergy(patientId, "Ovo", "CONFIRMED", "RESOLVED");

    const created = await issuePlan(doctor, encounterId, randomUUID());

    expect(created.documentType).toBe("ANAPHYLAXIS_ACTION_PLAN");
    const pdf = await downloadClinicalDocumentPdf(
      clinic.scope,
      doctor,
      created.id,
      CLIENT_META,
      documentStore,
    );
    expect(pdf.sha256).toBe(created.pdfSha256);
    const text = await extractPdfRawStreamText(pdf.bytes);
    for (const expected of [
      "PLANO DE AÇÃO DE ANAFILAXIA",
      "Amendoim",
      "Leite de vaca",
      "SINAIS LEVES",
      "SINAIS GRAVES (ANAFILAXIA)",
      "SAMU 192",
      "Adrenalina autoinjetora 0,15 mg IM na face externa da coxa.",
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain("Camarão");
    expect(text).not.toContain("Ovo");

    const audits = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, created.id), eq(auditLogs.action, "DOCUMENT_CREATED")));
    expect(audits).toHaveLength(1);
  });

  it("answers a repeated issuance with the same key with the same document", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Amendoim", "CONFIRMED");
    const idempotencyKey = randomUUID();

    const first = await issuePlan(doctor, encounterId, idempotencyKey);
    const second = await issuePlan(doctor, encounterId, idempotencyKey);

    expect(second.id).toBe(first.id);
    expect(await documentCount(encounterId)).toBe(1);
  });

  it("issues once when two first requests with the same key arrive together", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Amendoim", "CONFIRMED");
    const idempotencyKey = randomUUID();
    const issue = () =>
      issuePlan(doctor, encounterId, idempotencyKey).then((document) => document.id);

    const [a, b] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockIssuanceRequest(tx, idempotencyKey),
      racers: [issue, issue],
    });

    expect(typeof fulfilledValue(a)).toBe("string");
    expect(fulfilledValue(b)).toBe(fulfilledValue(a));
    expect(await documentCount(encounterId)).toBe(1);
  });

  it("refuses a plan without confirmed allergies (422)", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Camarão", "SUSPECTED");

    const issuing = issuePlan(doctor, encounterId, randomUUID());

    await expect(issuing).rejects.toBeInstanceOf(AnaphylaxisPlanWithoutConfirmedAllergiesError);
    await expect(issuing).rejects.toMatchObject({ statusCode: 422 });
    expect(await documentCount(encounterId)).toBe(0);
  });

  it("waits for an allergy being downgraded to suspected and then refuses (422, never 500)", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    const allergyId = await addAllergy(patientId, "Amendoim", "CONFIRMED");

    const [outcome] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) =>
        tx
          .update(patientAllergies)
          .set({ verification: "SUSPECTED" })
          .where(eq(patientAllergies.id, allergyId)),
      racers: [() => issuePlan(doctor, encounterId, randomUUID())],
    });

    expect(outcome?.status).toBe("rejected");
    expect(outcome?.status === "rejected" ? outcome.reason : null).toBeInstanceOf(
      AnaphylaxisPlanWithoutConfirmedAllergiesError,
    );
    expect(await documentCount(encounterId)).toBe(0);
  });

  it("refuses a secretary (403)", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Amendoim", "CONFIRMED");
    const secretaryUserId = await clinic.fixtures.user({ roles: ["SECRETARY"] });

    const issuing = issuePlan(secretaryActor(secretaryUserId), encounterId, randomUUID());

    await expect(issuing).rejects.toBeInstanceOf(AuthorizationError);
    await expect(issuing).rejects.toMatchObject({ statusCode: 403 });
    expect(await documentCount(encounterId)).toBe(0);
  });

  it("requires the rescue medication (validation)", async () => {
    const { patientId, encounterId } = await newPatientEncounter();
    await addAllergy(patientId, "Amendoim", "CONFIRMED");

    await expect(
      createClinicalDocument(
        clinic.scope,
        doctor,
        {
          idempotencyKey: randomUUID(),
          encounterId,
          documentType: "ANAPHYLAXIS_ACTION_PLAN",
          body: "Orientações.",
        },
        CLIENT_META,
        documentStore,
      ),
    ).rejects.toMatchObject({ name: "ZodError" });
  });
});
