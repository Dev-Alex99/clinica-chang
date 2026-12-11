import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinicalDocuments, clinics, patientMedications, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { DocumentEncounterNotFoundError } from "./document-errors";
import { downloadClinicalDocumentPdf, listClinicalDocuments } from "./document-service";
import type { IssuePrescriptionsInput } from "./document-schemas";
import { IssuanceRequestConflictError, lockIssuanceRequest } from "./document-issuance-requests";
import { issuePrescriptions } from "./prescription-batch-issuance";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "./prescription-issuance-policy";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prescription-batch",
};

const DIPYRONE = { medication: "Dipirona Sódica 500 mg (comprimido)", frequency: "6/6h se dor" };
const LORATADINE = { medication: "Loratadina 10 mg", frequency: "1x ao dia" };
const SERTRALINE = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
  quantity: "1 caixa (30 comprimidos)",
  duration: { kind: "DAYS", days: 30 },
} as const;
const LINEZOLID = { medication: "Linezolida 600 mg (comprimido)", frequency: "12/12h" };
const CLONAZEPAM = {
  medication: "Clonazepam 0,5 mg (comprimido)",
  catalogId: "med-clonazepam-0-5",
};

/** Fails the n-th write, as a storage outage in the middle of a grouped issuance would. */
class FailingNthWriteStore implements ImmutableObjectStore {
  public readonly bucketName: string;
  private writes = 0;

  constructor(
    private readonly inner: ImmutableObjectStore,
    private readonly failingWrite: number,
  ) {
    this.bucketName = inner.bucketName;
  }

  get(key: string): Promise<Uint8Array> {
    return this.inner.get(key);
  }

  async putImmutable(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.writes += 1;
    if (this.writes === this.failingWrite) {
      throw new Error("object store unavailable");
    }
    await this.inner.putImmutable(key, bytes, contentType);
  }
}

async function rejectionOf(issue: Promise<unknown>): Promise<unknown> {
  return issue.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("issuePrescriptions (grouped issuance, spec 03 D9)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let scope: TenantScope;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let doctor: AuthActor;
  let encounterParams: { professionalId: string; specialtyId: string; roomId: string };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    scope = clinic.scope;
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-rx-batch-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");

    const professional = await clinic.fixtures.professional();
    doctor = {
      userId: professional.userId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: professional.professionalId,
      councilType: "CRM",
      councilNumber: "123456",
      councilActive: true,
    };
    encounterParams = {
      professionalId: professional.professionalId,
      specialtyId: await clinic.fixtures.specialty(),
      roomId: await clinic.fixtures.room(),
    };
    // The Receita de Controle Especial prints the clinic's phone.
    await databases.owner
      .update(clinics)
      .set({ phone: "(73) 3284-1234" })
      .where(eq(clinics.id, clinic.clinicId));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  /** A patient with the full address the RCE requires, in consultation. */
  async function newConsultation(): Promise<{ patientId: string; encounterId: string }> {
    const patientId = await clinic.fixtures.patient();
    await scope.run((tx) =>
      tx
        .update(patients)
        .set({
          addressStreet: "Rua das Flores",
          addressNumber: "10",
          addressNeighborhood: "Centro",
          addressCity: "Pau Brasil",
          addressUf: "BA",
        })
        .where(eq(patients.id, patientId)),
    );
    const encounterId = await clinic.fixtures.encounter({ patientId, ...encounterParams });
    return { patientId, encounterId };
  }

  function issue(
    target: { patientId: string; encounterId: string },
    input: Omit<IssuePrescriptionsInput, "encounterId" | "patientId" | "idempotencyKey"> & {
      idempotencyKey?: string;
    },
    store: ImmutableObjectStore = documentStore,
    asScope: TenantScope = scope,
  ) {
    return issuePrescriptions(
      asScope,
      doctor,
      { idempotencyKey: randomUUID(), ...target, ...input },
      CLIENT_META,
      store,
    );
  }

  async function documentsOf(encounterId: string) {
    return databases.owner
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
  }

  it("issues three items in two groups as two documents, each with its stored PDF", async () => {
    const target = await newConsultation();

    const created = await issue(target, {
      title: "Receita pós-consulta",
      body: "Retorno em 30 dias.",
      items: [DIPYRONE, SERTRALINE, LORATADINE],
    });

    expect(created).toHaveLength(2);
    const listed = await listClinicalDocuments(
      scope,
      doctor,
      { encounterId: target.encounterId },
      CLIENT_META,
    );
    const payloads = new Map(
      listed.flatMap((document) =>
        "payload" in document ? [[document.id, document.payload] as const] : [],
      ),
    );
    const [simple, controlled] = created.map((document) => payloads.get(document.id));
    expect(simple).toMatchObject({
      prescriptionCategory: "SIMPLE",
      title: "Receita pós-consulta",
      body: "Retorno em 30 dias.",
      items: [{ medication: DIPYRONE.medication }, { medication: LORATADINE.medication }],
    });
    expect(controlled).toMatchObject({
      prescriptionCategory: "CONTROLLED_SPECIAL",
      body: "",
      items: [
        {
          medication: SERTRALINE.medication,
          controlled: {
            list: "C1",
            requiredForm: "RECEITA_CONTROLE_ESPECIAL",
            substanceDcb: "sertralina",
          },
        },
      ],
    });
    expect(controlled?.title).toBeUndefined();

    for (const document of created) {
      const pdf = await downloadClinicalDocumentPdf(
        scope,
        doctor,
        document.id,
        CLIENT_META,
        documentStore,
      );
      expect(pdf.fileKind).toBe("ISSUED_PDF");
      expect(pdf.sha256).toBe(document.pdfSha256);
    }
    const audits = await databases.owner
      .select({ resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "DOCUMENT_CREATED"),
          inArray(
            auditLogs.resourceId,
            created.map((document) => document.id),
          ),
        ),
      );
    expect(audits).toHaveLength(2);
  });

  it("audits a listing by encounter against the encounter's patient (review N11)", async () => {
    const target = await newConsultation();
    const listingMeta = { ...CLIENT_META, userAgent: `vitest-listing-${target.encounterId}` };

    await listClinicalDocuments(scope, doctor, { encounterId: target.encounterId }, listingMeta);

    const audits = await databases.owner
      .select({ patientId: auditLogs.patientId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "DOCUMENT_LISTED"),
          eq(auditLogs.userAgent, listingMeta.userAgent),
        ),
      );
    expect(audits).toEqual([{ patientId: target.patientId }]);
  });

  it("leaves no document when the second PDF cannot be stored", async () => {
    const target = await newConsultation();

    const error = await rejectionOf(
      issue(target, { items: [DIPYRONE, SERTRALINE] }, new FailingNthWriteStore(documentStore, 2)),
    );

    expect(error).toBeInstanceOf(Error);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  async function medicationsOf(patientId: string) {
    return databases.owner
      .select({
        medicationName: patientMedications.medicationName,
        isActive: patientMedications.isActive,
        sourceDocumentId: patientMedications.sourceDocumentId,
        lastPrescribedDocumentId: patientMedications.lastPrescribedDocumentId,
      })
      .from(patientMedications)
      .where(eq(patientMedications.patientId, patientId));
  }

  it("adds the items of every grouped prescription to the medications in use", async () => {
    const target = await newConsultation();

    const created = await issue(target, { items: [DIPYRONE, SERTRALINE] });

    expect(created).toHaveLength(2);
    const [simple, controlled] = created;
    const medications = await medicationsOf(target.patientId);
    expect(
      [...medications].sort((left, right) =>
        left.medicationName.localeCompare(right.medicationName),
      ),
    ).toEqual([
      {
        medicationName: SERTRALINE.medication,
        isActive: true,
        sourceDocumentId: controlled?.id,
        lastPrescribedDocumentId: controlled?.id,
      },
      {
        medicationName: DIPYRONE.medication,
        isActive: true,
        sourceDocumentId: simple?.id,
        lastPrescribedDocumentId: simple?.id,
      },
    ]);
    const syncAudits = await databases.owner
      .select({ resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, target.patientId),
          eq(auditLogs.action, "PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION"),
        ),
      );
    expect(syncAudits).toHaveLength(2);
  });

  it("adds no medication in use when the second PDF cannot be stored", async () => {
    const target = await newConsultation();

    const error = await rejectionOf(
      issue(target, { items: [DIPYRONE, SERTRALINE] }, new FailingNthWriteStore(documentStore, 2)),
    );

    expect(error).toBeInstanceOf(Error);
    expect(await medicationsOf(target.patientId)).toHaveLength(0);
  });

  it("requires one override for a critical interaction across prescriptions, stored on both", async () => {
    const target = await newConsultation();

    const refusal = await rejectionOf(issue(target, { items: [LINEZOLID, SERTRALINE] }));
    if (!(refusal instanceof PrescriptionSafetyAckRequiredError)) {
      throw new Error("Expected PRESCRIPTION_SAFETY_ACK_REQUIRED");
    }
    expect(refusal.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);

    const acknowledgedAlertIds = refusal.alerts.map((alert) => alert.id);
    const justification = "Sem alternativa terapêutica; monitorar sinais serotoninérgicos.";
    const created = await issue(target, {
      items: [LINEZOLID, SERTRALINE],
      safetyOverride: { acknowledgedAlertIds, justification },
    });

    expect(created).toHaveLength(2);
    const listed = await listClinicalDocuments(
      scope,
      doctor,
      { encounterId: target.encounterId },
      CLIENT_META,
    );
    for (const document of listed) {
      expect("payload" in document ? document.payload.safetyReview : null).toEqual({
        alerts: [{ id: acknowledgedAlertIds[0], kind: "DRUG_INTERACTION", severity: "CRITICAL" }],
        override: { acknowledgedAlertIds, justification },
      });
    }
    const overrideAudits = await databases.owner
      .select({ resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "PRESCRIPTION_SAFETY_OVERRIDDEN"),
          eq(auditLogs.patientId, target.patientId),
        ),
      );
    expect(overrideAudits.map((audit) => audit.resourceId).sort()).toEqual(
      created.map((document) => document.id).sort(),
    );
  });

  it("still refuses a B1 medication, audits the block and issues nothing", async () => {
    const target = await newConsultation();

    const error = await rejectionOf(issue(target, { items: [DIPYRONE, CLONAZEPAM] }));

    expect(error).toBeInstanceOf(PrescriptionIssuanceRejectedError);
    expect(error instanceof PrescriptionIssuanceRejectedError ? error.code : null).toBe(
      "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
    );
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
    const blockedAudits = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, target.patientId),
          eq(auditLogs.action, "CONTROLLED_PRESCRIPTION_BLOCKED"),
        ),
      );
    expect(blockedAudits).toEqual([
      {
        metadata: {
          encounterId: target.encounterId,
          blocked: [{ list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" }],
        },
      },
    ]);
  });

  it("does not see another clinic's encounter (404)", async () => {
    const target = await newConsultation();
    const otherClinic = await createTestClinic(databases);

    const error = await rejectionOf(
      issue(target, { items: [DIPYRONE] }, documentStore, otherClinic.scope),
    );

    expect(error).toBeInstanceOf(DocumentEncounterNotFoundError);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  describe("idempotency (review I1: a double Ctrl+Enter must not issue two RCEs)", () => {
    it("answers a repeated request with the documents it already issued", async () => {
      const target = await newConsultation();
      const idempotencyKey = randomUUID();

      const first = await issue(target, { idempotencyKey, items: [DIPYRONE, SERTRALINE] });
      const second = await issue(target, { idempotencyKey, items: [DIPYRONE, SERTRALINE] });

      expect(first).toHaveLength(2);
      expect(second.map((document) => document.id)).toEqual(first.map((document) => document.id));
      expect(await documentsOf(target.encounterId)).toHaveLength(2);
    });

    it("issues once when two requests with the same key arrive together", async () => {
      const target = await newConsultation();
      const idempotencyKey = randomUUID();
      const issueBoth = () =>
        issue(target, { idempotencyKey, items: [DIPYRONE, SERTRALINE] }).then((documents) =>
          documents.map((document) => document.id),
        );

      const [a, b] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(scope),
        // Holds the request's lock so both racers are queued before either can issue.
        hold: (tx) => lockIssuanceRequest(tx, idempotencyKey),
        racers: [issueBoth, issueBoth],
      });

      expect(fulfilledValue(a)).toHaveLength(2);
      expect(fulfilledValue(b)).toEqual(fulfilledValue(a));
      expect(await documentsOf(target.encounterId)).toHaveLength(2);
    });

    it("refuses the same key with another prescription (409), issuing nothing more", async () => {
      const target = await newConsultation();
      const idempotencyKey = randomUUID();
      await issue(target, { idempotencyKey, items: [DIPYRONE] });

      const error = await rejectionOf(issue(target, { idempotencyKey, items: [LORATADINE] }));

      expect(error).toBeInstanceOf(IssuanceRequestConflictError);
      expect(await documentsOf(target.encounterId)).toHaveLength(1);
    });
  });
});
