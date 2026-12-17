import type { ClinicalDocument } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import {
  auditControlledPrescriptionBlocked,
  authorizeDocumentIssuer,
  medicalChartOf,
  openDocumentIssuance,
  resolveActorRole,
} from "./document-issuer";
import type { IssuanceContext } from "./document-issuer";
import { cascadeDocumentIssuance } from "./document-issuance-cascade";
import { issueDocumentsWithPdfs } from "./document-issuance-phases";
import type { DocumentToIssue, IssuancePlan, IssuedDocument } from "./document-issuance-phases";
import { issuanceRequestHash } from "./document-issuance-requests";
import { issuePrescriptionsSchema, persistedDocumentPayloadSchema } from "./document-schemas";
import type { IssuePrescriptionsInput, PersistedDocumentPayload } from "./document-schemas";
import { decideGroupedPrescriptionIssuance } from "./grouped-prescription-policy";
import type { GroupedPrescriptionDocument } from "./grouped-prescription-policy";
import type { OverriddenAlert } from "./prescription-issuance-policy";
import {
  loadPatientSafetyFacts,
  patientAddressFactsOf,
  prescriptionIssuanceRequestOf,
  prescriptionSafetyOverrideAuditMetadata,
  withApprovedPrescription,
} from "./prescription-issuance";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "./prescription-issuance-policy";

/** One printed prescription of a grouped issuance, with what its audit needs. */
interface PlannedPrescription extends DocumentToIssue {
  readonly category: GroupedPrescriptionDocument["category"];
  readonly overriddenAlerts: readonly OverriddenAlert[];
}

/**
 * `POST /api/v1/documents/prescriptions` (spec 03, D9): every medication of the consultation
 * in one request, issued as one prescription per printed form (`groupPrescriptionItems`). Their
 * rows commit in a single transaction, so either all of them are issued or none is; the PDFs
 * render before it, outside any transaction (`issueDocumentsWithPdfs`).
 */
export async function issuePrescriptions(
  scope: TenantScope,
  actor: AuthActor,
  input: IssuePrescriptionsInput,
  clientMeta: RequestClientMetadata,
  documentStore: ImmutableObjectStore,
): Promise<readonly ClinicalDocument[]> {
  const parsed = issuePrescriptionsSchema.parse(input);
  const resource = "medical_documents" as const;
  const issuingProfessionalId = await authorizeDocumentIssuer(
    scope,
    actor,
    resource,
    parsed.patientId,
    clientMeta,
  );
  // Set once the issuing transaction opened the chart: a blocked prescription is audited on it.
  const opened: { context: IssuanceContext | null } = { context: null };
  const requestPayload: PersistedDocumentPayload = persistedDocumentPayloadSchema.parse({
    schemaVersion: 1,
    body: parsed.body,
    releasedForReception: parsed.releasedForReception,
    items: parsed.items,
  });

  /** One printed prescription: its items, the instructions it carries and the doctor's title. */
  function payloadOf(document: GroupedPrescriptionDocument): PersistedDocumentPayload {
    const controlled = document.category === "CONTROLLED_SPECIAL";
    return persistedDocumentPayloadSchema.parse({
      schemaVersion: 1,
      ...(parsed.title !== undefined && !controlled ? { title: parsed.title } : {}),
      body: document.carriesBody ? parsed.body : "",
      releasedForReception: parsed.releasedForReception,
      prescriptionCategory: document.category,
      ...(document.category === "ANTIMICROBIAL" && parsed.continuousUse === true
        ? { continuousUse: true }
        : {}),
      items: document.itemIndexes.flatMap((index) => parsed.items[index] ?? []),
    });
  }

  const clinicStore = scopeObjectStore(documentStore, scope.clinicId);
  /** Every printed prescription of the request, from the data as read now; writes nothing. */
  async function planGroups(
    tx: TenantTx,
    context: IssuanceContext,
  ): Promise<IssuancePlan<PlannedPrescription>> {
    const clinic = await getClinicBranding(tx);
    const safetyFacts = await loadPatientSafetyFacts(tx, medicalChartOf(context));
    const decision = decideGroupedPrescriptionIssuance(
      {
        ...prescriptionIssuanceRequestOf(requestPayload, parsed.safetyOverride),
        markAsAntimicrobial: parsed.markAsAntimicrobial,
      },
      {
        ...safetyFacts,
        patientAddress: patientAddressFactsOf(context.patient),
        clinicPhone: clinic.phone,
      },
    );
    if (decision.outcome === "REJECT") {
      throw new PrescriptionIssuanceRejectedError(decision.rejection);
    }
    if (decision.outcome === "SAFETY_ACK_REQUIRED") {
      throw new PrescriptionSafetyAckRequiredError(decision.alerts);
    }
    const documents = decision.documents.map((document) => ({
      documentType: "PRESCRIPTION" as const,
      payload: withApprovedPrescription(payloadOf(document), {
        category: document.category,
        classifiedItems: document.classifiedItems,
        safetyReview: decision.safetyReview,
        overriddenAlerts: decision.overriddenAlerts,
      }),
      category: document.category,
      overriddenAlerts: decision.overriddenAlerts,
    }));
    return { clinic, documents };
  }

  /** Each issued prescription's cascade and fail-closed audit, in the committing transaction. */
  async function recordGroups(
    tx: TenantTx,
    context: IssuanceContext,
    issued: readonly IssuedDocument<PlannedPrescription>[],
  ): Promise<void> {
    const actorMeta = {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
    };
    for (const { document, created, pdfSha256 } of issued) {
      await cascadeDocumentIssuance(
        tx,
        medicalChartOf(context),
        created,
        document.payload,
        actorMeta,
      );
      const auditBase = {
        ...actorMeta,
        resourceType: resource,
        resourceId: created.id,
        patientId: created.patientId,
      };
      await recordAuditEvent(tx, {
        ...auditBase,
        action: "DOCUMENT_CREATED",
        metadata: {
          documentType: created.documentType,
          encounterId: created.encounterId,
          verificationCode: created.verificationCode,
          releasedForReception: parsed.releasedForReception,
          pdfSha256,
          prescriptionCategory: document.category,
          groupedIssuanceSize: issued.length,
        },
      });
      if (document.overriddenAlerts.length > 0) {
        await recordAuditEvent(tx, {
          ...auditBase,
          action: "PRESCRIPTION_SAFETY_OVERRIDDEN",
          metadata: prescriptionSafetyOverrideAuditMetadata(document.overriddenAlerts),
        });
      }
    }
  }

  // Review I1: a repeated request (double Ctrl+Enter, retry) answers what the first one issued.
  // Review N5: the chart is opened in each issuing transaction, so access cannot lapse in between.
  // Ticket 04: the PDFs render between two short transactions, holding no connection.
  try {
    return await issueDocumentsWithPdfs(scope, clinicStore, {
      open: async (tx) => {
        const context = await openDocumentIssuance(
          tx,
          actor,
          resource,
          parsed,
          issuingProfessionalId,
        );
        opened.context = context;
        return context;
      },
      request: (context) => ({
        idempotencyKey: parsed.idempotencyKey,
        requestedByUserId: actor.userId,
        encounterId: context.encounterRow.id,
        requestSha256: issuanceRequestHash(parsed),
      }),
      plan: planGroups,
      record: recordGroups,
    });
  } catch (error: unknown) {
    if (opened.context !== null) {
      await auditControlledPrescriptionBlocked(
        scope,
        actor,
        resource,
        opened.context.encounterRow,
        clientMeta,
        error,
      );
    }
    throw error;
  }
}
