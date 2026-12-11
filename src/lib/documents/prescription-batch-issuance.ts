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
  renderAndInsertDocument,
  resolveActorRole,
} from "./document-issuer";
import type { IssuanceContext } from "./document-issuer";
import { cascadeDocumentIssuance } from "./document-issuance-cascade";
import { issuanceRequestHash, issueOnce } from "./document-issuance-requests";
import { issuePrescriptionsSchema, persistedDocumentPayloadSchema } from "./document-schemas";
import type { IssuePrescriptionsInput, PersistedDocumentPayload } from "./document-schemas";
import { decideGroupedPrescriptionIssuance } from "./grouped-prescription-policy";
import type { GroupedPrescriptionDocument } from "./grouped-prescription-policy";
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

/**
 * `POST /api/v1/documents/prescriptions` (spec 03, D9): every medication of the consultation
 * in one request, issued as one prescription per printed form (`groupPrescriptionItems`) in a
 * single transaction, so either all of them are issued or none is.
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
  /** Every printed prescription of the request, inside the issuing transaction. */
  async function issueGroups(
    tx: TenantTx,
    context: IssuanceContext,
  ): Promise<readonly ClinicalDocument[]> {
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

    const created: ClinicalDocument[] = [];
    for (const document of decision.documents) {
      const payload = withApprovedPrescription(payloadOf(document), {
        category: document.category,
        classifiedItems: document.classifiedItems,
        safetyReview: decision.safetyReview,
        overriddenAlerts: decision.overriddenAlerts,
      });
      const issued = await renderAndInsertDocument(tx, clinicStore, {
        context,
        clinic,
        documentType: "PRESCRIPTION",
        payload,
      });
      const actorMeta = {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
      };
      await cascadeDocumentIssuance(
        tx,
        medicalChartOf(context),
        issued.created,
        payload,
        actorMeta,
      );
      const auditBase = {
        ...actorMeta,
        resourceType: resource,
        resourceId: issued.created.id,
        patientId: issued.created.patientId,
      };
      await recordAuditEvent(tx, {
        ...auditBase,
        action: "DOCUMENT_CREATED",
        metadata: {
          documentType: issued.created.documentType,
          encounterId: issued.created.encounterId,
          verificationCode: issued.created.verificationCode,
          releasedForReception: parsed.releasedForReception,
          pdfSha256: issued.pdfSha256,
          prescriptionCategory: document.category,
          groupedIssuanceSize: decision.documents.length,
        },
      });
      if (decision.overriddenAlerts.length > 0) {
        await recordAuditEvent(tx, {
          ...auditBase,
          action: "PRESCRIPTION_SAFETY_OVERRIDDEN",
          metadata: prescriptionSafetyOverrideAuditMetadata(decision.overriddenAlerts),
        });
      }
      created.push(issued.created);
    }
    return created;
  }

  // Review I1: a repeated request (double Ctrl+Enter, retry) answers what the first one issued.
  // Review N5: the chart is opened in the issuing transaction, so access cannot lapse in between.
  const issue = scope.run(async (tx) => {
    const context = await openDocumentIssuance(tx, actor, resource, parsed, issuingProfessionalId);
    opened.context = context;
    const issuanceRequest = {
      idempotencyKey: parsed.idempotencyKey,
      requestedByUserId: actor.userId,
      encounterId: context.encounterRow.id,
      requestSha256: issuanceRequestHash(parsed),
    };
    return issueOnce(tx, issuanceRequest, () => issueGroups(tx, context));
  });

  try {
    return await issue;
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
