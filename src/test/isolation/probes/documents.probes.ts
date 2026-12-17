import { randomBytes, randomUUID } from "node:crypto";
import {
  downloadAttachment,
  listAttachments,
  uploadAttachment,
} from "@/lib/attachments/attachment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { denyConsentAccess } from "@/lib/consents/consent-access";
import { reissueConsentTerm } from "@/lib/consents/consent-reissue";
import {
  createConsentTerm,
  listPatientConsents,
  renderConsentTermPdf,
} from "@/lib/consents/consent-service";
import { getTcleTemplate } from "@/lib/consents/tcle-templates";
import { backfillMissingDocumentPdfs } from "@/lib/documents/backfill-document-pdfs";
import {
  createClinicalDocument,
  downloadClinicalDocumentPdf,
  listClinicalDocuments,
  revokeClinicalDocument,
} from "@/lib/documents/document-service";
import {
  auditControlledPrescriptionBlocked,
  authorizeDocumentIssuer,
  openDocumentIssuance,
  recordAccessDenied,
} from "@/lib/documents/document-issuer";
import { issueDocumentsWithPdfs } from "@/lib/documents/document-issuance-phases";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { scopeObjectStore } from "@/lib/storage/clinic-object-store";
import { issuePrescriptions } from "@/lib/documents/prescription-batch-issuance";
import {
  formRequiredRejection,
  PrescriptionIssuanceRejectedError,
} from "@/lib/documents/prescription-issuance-policy";
import { createDocumentShareLink } from "@/lib/documents/share-service";
import { createOnboardingLink, listOnboardingLinks } from "@/lib/onboarding/onboarding-service";
import { createReferral, listReferrals, resolveReferral } from "@/lib/referrals/referral-service";
import {
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  listTemplates,
  shareTemplate,
  updateTemplate,
} from "@/lib/templates/template-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function unique(label: string): string {
  return `${label} ${randomBytes(4).toString("hex")}`;
}

function consentInput(patientId: string, encounterId?: string) {
  const template = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");
  return {
    patientId,
    ...(encounterId === undefined ? {} : { encounterId }),
    templateKey: template.key,
    title: template.title,
    bodyText: template.bodyText,
  };
}

function certificateFor(encounterId: string, patientId?: string) {
  return {
    encounterId,
    ...(patientId === undefined ? {} : { patientId }),
    documentType: "MEDICAL_CERTIFICATE" as const,
    body: "Atestado da sonda de isolamento.",
    certificateKind: "COMPARECIMENTO" as const,
  };
}

/** Documents, share links, attachments, consents, onboarding, templates and referrals. */
export const DOCUMENT_PROBES: readonly ServiceProbe[] = [
  {
    operation: listAttachments,
    scenario: "lists the attachments of the other clinic's patient",
    expect: "notFound",
    run: (w) => listAttachments(w.scope, w.actors.doctor, { patientId: w.target.patientId }, META),
  },
  {
    operation: uploadAttachment,
    scenario: "uploads a file to the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      uploadAttachment(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.target.patientId,
          fileName: "sonda.png",
          mimeType: "image/png",
          data: PNG_BYTES,
        },
        META,
        w.attachmentStorage,
      ),
  },
  {
    operation: uploadAttachment,
    scenario: "uploads a file of its own patient to the other clinic's encounter",
    expect: "refused",
    run: (w) =>
      uploadAttachment(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          encounterId: w.target.encounterId,
          fileName: "sonda.png",
          mimeType: "image/png",
          data: PNG_BYTES,
        },
        META,
        w.attachmentStorage,
      ),
  },
  {
    operation: downloadAttachment,
    scenario: "downloads the other clinic's attachment",
    expect: "notFound",
    run: (w) =>
      downloadAttachment(
        w.scope,
        w.actors.doctor,
        w.target.attachmentId,
        META,
        w.attachmentStorage,
      ),
  },
  {
    operation: denyConsentAccess,
    scenario: "audits a denial naming the other clinic's patient and term, and refuses",
    expect: "noLeak",
    withoutPositiveControl:
      "an audit-and-throw helper: it reads no clinic row and always answers 403",
    run: (w) =>
      denyConsentAccess(w.scope, w.actors.secretary, {
        resource: "medical_documents",
        action: "read",
        resourceId: w.target.consentTermId,
        patientId: w.target.patientId,
        reason: "Isolation probe",
        userMessagePtBr: "Acesso negado.",
        clientMeta: META,
      }).then(
        () => Promise.reject(new Error("denyConsentAccess resolved")),
        (error: unknown) =>
          error instanceof AuthorizationError ? "refused" : Promise.reject(error),
      ),
  },
  {
    operation: reissueConsentTerm,
    scenario: "reissues the other clinic's consent term",
    expect: "notFound",
    run: (w) => reissueConsentTerm(w.scope, w.actors.doctor, w.target.consentTermId, META),
  },
  {
    operation: listPatientConsents,
    scenario: "lists the consent terms of the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      listPatientConsents(w.scope, w.actors.doctor, { patientId: w.target.patientId }, META),
  },
  {
    operation: listPatientConsents,
    scenario: "lists its own patient's terms filtered by the other clinic's encounter",
    expect: "noLeak",
    withoutPositiveControl: "the filter pairs the acting clinic's patient with a foreign encounter",
    run: (w) =>
      listPatientConsents(
        w.scope,
        w.actors.doctor,
        { patientId: w.own.patientId, encounterId: w.target.encounterId },
        META,
      ),
  },
  {
    operation: createConsentTerm,
    scenario: "issues a term for the other clinic's patient",
    expect: "notFound",
    run: (w) => createConsentTerm(w.scope, w.actors.doctor, consentInput(w.target.patientId), META),
  },
  {
    operation: createConsentTerm,
    scenario: "issues a term for its own patient on the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      createConsentTerm(
        w.scope,
        w.actors.doctor,
        consentInput(w.own.patientId, w.target.encounterId),
        META,
      ),
  },
  {
    operation: renderConsentTermPdf,
    scenario: "exports the other clinic's consent term",
    expect: "notFound",
    run: (w) => renderConsentTermPdf(w.scope, w.actors.doctor, w.target.consentTermId, META),
  },
  {
    operation: listClinicalDocuments,
    scenario: "lists the documents of the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      listClinicalDocuments(w.scope, w.actors.doctor, { patientId: w.target.patientId }, META),
  },
  {
    operation: listClinicalDocuments,
    scenario: "lists the documents of the other clinic's encounter",
    expect: "noLeak",
    run: (w) =>
      listClinicalDocuments(w.scope, w.actors.doctor, { encounterId: w.target.encounterId }, META),
  },
  {
    operation: createClinicalDocument,
    scenario: "issues a certificate on the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      createClinicalDocument(
        w.scope,
        w.actors.doctor,
        certificateFor(w.target.encounterId),
        META,
        w.documentStore,
      ),
  },
  {
    operation: issueDocumentsWithPdfs,
    scenario: "opens an issuance on the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      issueDocumentsWithPdfs(w.scope, scopeObjectStore(w.documentStore, w.scope.clinicId), {
        open: (tx) =>
          openDocumentIssuance(
            tx,
            w.actors.doctor,
            "medical_documents",
            { encounterId: w.target.encounterId },
            w.actors.doctor.professionalId ?? "",
          ),
        request: () => null,
        plan: async (tx) => ({ clinic: await getClinicBranding(tx), documents: [] }),
        record: async () => undefined,
      }),
  },
  {
    operation: issuePrescriptions,
    scenario: "issues grouped prescriptions on the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      issuePrescriptions(
        w.scope,
        w.actors.doctor,
        {
          idempotencyKey: randomUUID(),
          encounterId: w.target.encounterId,
          items: [{ medication: "Dipirona Sódica 500 mg (comprimido)" }],
        },
        META,
        w.documentStore,
      ),
  },
  {
    operation: issuePrescriptions,
    scenario: "issues grouped prescriptions on its own encounter naming the other clinic's patient",
    expect: "refused",
    run: (w) =>
      issuePrescriptions(
        w.scope,
        w.actors.doctor,
        {
          idempotencyKey: randomUUID(),
          encounterId: w.own.encounterId,
          patientId: w.target.patientId,
          items: [{ medication: "Dipirona Sódica 500 mg (comprimido)" }],
        },
        META,
        w.documentStore,
      ),
  },
  {
    operation: authorizeDocumentIssuer,
    scenario: "authorizes an issuer naming the other clinic's patient",
    expect: "noLeak",
    withoutPositiveControl:
      "an RBAC check: it reads no clinic row and returns the actor's own professional id",
    run: (w) =>
      authorizeDocumentIssuer(
        w.scope,
        w.actors.doctor,
        "medical_documents",
        w.target.patientId,
        META,
      ),
  },
  {
    operation: recordAccessDenied,
    scenario: "audits a denial naming the other clinic's patient",
    expect: "noLeak",
    withoutPositiveControl: "an audit writer: it reads no clinic row and returns nothing",
    run: (w) =>
      recordAccessDenied(
        w.scope,
        w.actors.secretary,
        "medical_documents",
        null,
        w.target.patientId,
        META,
        "Isolation probe",
      ),
  },
  {
    operation: auditControlledPrescriptionBlocked,
    scenario: "audits a blocked prescription naming the other clinic's encounter",
    expect: "noLeak",
    withoutPositiveControl: "an audit writer: it reads no clinic row and returns nothing",
    run: (w) =>
      auditControlledPrescriptionBlocked(
        w.scope,
        w.actors.doctor,
        "medical_documents",
        { id: w.target.encounterId, patientId: w.target.patientId },
        META,
        new PrescriptionIssuanceRejectedError(
          formRequiredRejection([
            {
              itemIndex: 0,
              medication: "Clonazepam",
              list: "B1",
              requiredForm: "NOTIFICACAO_RECEITA_B",
            },
          ]),
        ),
      ),
  },
  {
    operation: createClinicalDocument,
    scenario: "issues a certificate on its own encounter naming the other clinic's patient",
    expect: "refused",
    run: (w) =>
      createClinicalDocument(
        w.scope,
        w.actors.doctor,
        certificateFor(w.own.encounterId, w.target.patientId),
        META,
        w.documentStore,
      ),
  },
  {
    operation: revokeClinicalDocument,
    scenario: "revokes the other clinic's document",
    expect: "notFound",
    run: (w) =>
      revokeClinicalDocument(
        w.scope,
        w.actors.doctor,
        w.target.documentId,
        { reason: "Sonda de isolamento" },
        META,
      ),
  },
  {
    operation: downloadClinicalDocumentPdf,
    scenario: "downloads the other clinic's document PDF",
    expect: "notFound",
    run: (w) =>
      downloadClinicalDocumentPdf(
        w.scope,
        w.actors.doctor,
        w.target.documentId,
        META,
        w.documentStore,
      ),
  },
  {
    operation: backfillMissingDocumentPdfs,
    scenario: "backfills the PDF of the other clinic's document",
    expect: "noLeak",
    withoutPositiveControl:
      "the graph's document already has its PDF file row, so nothing is backfilled in its own clinic either",
    run: (w) =>
      backfillMissingDocumentPdfs(w.scope, w.documentStore, { documentIds: [w.target.documentId] }),
  },
  {
    operation: createDocumentShareLink,
    scenario: "shares the other clinic's document",
    expect: "notFound",
    run: (w) => createDocumentShareLink(w.scope, w.actors.doctor, w.target.documentId, {}, META),
  },
  {
    operation: createOnboardingLink,
    scenario: "creates a pre-registration link of its own",
    expect: "noLeak",
    withoutPositiveControl: "a new link has no reference to any other row",
    run: (w) =>
      createOnboardingLink(
        w.scope,
        w.actors.secretary,
        { expectedName: unique("Paciente Sonda") },
        META,
      ),
  },
  {
    operation: listOnboardingLinks,
    scenario: "lists the pre-registration links",
    expect: "noLeak",
    run: (w) => listOnboardingLinks(w.scope, w.actors.secretary),
  },
  {
    operation: listTemplates,
    scenario: "lists the templates",
    expect: "noLeak",
    run: (w) => listTemplates(w.scope, w.actors.doctor),
  },
  {
    operation: createTemplate,
    scenario: "creates a template of its own",
    expect: "noLeak",
    withoutPositiveControl: "a new template has no reference to any other row",
    run: (w) =>
      createTemplate(
        w.scope,
        w.actors.doctor,
        {
          category: "SOAP_SNIPPET",
          title: unique("Modelo Sonda"),
          content: { section: "S", text: "Sonda" },
        },
        META,
      ),
  },
  {
    operation: updateTemplate,
    scenario: "edits the other clinic's shared template",
    expect: "notFound",
    run: (w) =>
      updateTemplate(
        w.scope,
        w.actors.doctor,
        w.target.templateId,
        { title: unique("Sonda") },
        META,
      ),
  },
  {
    operation: duplicateTemplate,
    scenario: "duplicates the other clinic's shared template",
    expect: "notFound",
    run: (w) => duplicateTemplate(w.scope, w.actors.doctor, w.target.templateId, META),
  },
  {
    operation: shareTemplate,
    scenario: "shares the other clinic's template",
    expect: "notFound",
    run: (w) => shareTemplate(w.scope, w.actors.doctor, w.target.templateId, META),
  },
  {
    operation: deleteTemplate,
    scenario: "deletes the other clinic's template",
    expect: "notFound",
    run: (w) => deleteTemplate(w.scope, w.actors.doctor, w.target.templateId, META),
  },
  {
    operation: listReferrals,
    scenario: "lists the referrals",
    expect: "noLeak",
    run: (w) => listReferrals(w.scope, w.actors.secretary, {}),
  },
  {
    operation: createReferral,
    scenario: "refers the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createReferral(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.target.patientId,
          kind: "INTERNAL_REFERRAL",
          targetSpecialtyId: w.own.psychologySpecialtyId,
        },
        META,
      ),
  },
  {
    operation: createReferral,
    scenario: "refers its own patient from the other clinic's encounter",
    expect: "refused",
    run: (w) =>
      createReferral(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          sourceEncounterId: w.target.encounterId,
          kind: "INTERNAL_REFERRAL",
        },
        META,
      ),
  },
  {
    operation: createReferral,
    scenario: "refers its own patient to the other clinic's specialty",
    expect: "refused",
    run: (w) =>
      createReferral(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          kind: "INTERNAL_REFERRAL",
          targetSpecialtyId: w.target.psychologySpecialtyId,
        },
        META,
      ),
  },
  {
    operation: createReferral,
    scenario: "refers its own patient to the other clinic's psychologist",
    expect: "refused",
    run: (w) =>
      createReferral(
        w.scope,
        w.actors.doctor,
        {
          patientId: w.own.patientId,
          kind: "INTERNAL_REFERRAL",
          targetProfessionalId: w.target.psychologistProfessionalId,
        },
        META,
      ),
  },
  {
    operation: resolveReferral,
    scenario: "resolves the other clinic's referral",
    expect: "notFound",
    run: (w) =>
      resolveReferral(
        w.scope,
        w.actors.secretary,
        w.target.referralId,
        { status: "DISMISSED" },
        META,
      ),
  },
];
