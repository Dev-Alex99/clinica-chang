import { createHash, randomBytes } from "node:crypto";
import type { ClinicId } from "@/db/clinic-id";
import {
  attachments,
  clinicalDocumentFiles,
  clinicalDocuments,
  clinicalTemplates,
  consentTerms,
  dataSubjectRequests,
  documentIssuanceRequests,
  documentShareLinks,
  examOrders,
  internalReferrals,
  patientPrivacyRecords,
  payments,
  productTourProgress,
  scheduleBlocks,
  servicePrices,
  tvDisplayDevices,
} from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { hashConsentToken } from "@/lib/consents/consent-service";
import { hashTvDeviceToken } from "@/lib/painel/tv-device-service";
import { PRIVACY_TEXT_VERSION } from "@/lib/privacy/privacy-record-kinds";
import type { ClinicGraphTokens, TeamRows } from "./clinic-graph";

/**
 * Documents, consent, referral, template, exam order, finance, blocks, TV, the admin's
 * first-run tour progress and the patient's privacy notice acknowledgement of a clinic graph.
 */

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function uniqueSuffix(): string {
  return randomBytes(5).toString("hex");
}

export interface PaperworkRows {
  readonly documentId: string;
  readonly shareLinkId: string;
  readonly attachmentId: string;
  readonly consentTermId: string;
  readonly referralId: string;
  readonly templateId: string;
  readonly examOrderId: string;
  readonly servicePriceId: string;
  readonly paymentId: string;
  readonly scheduleBlockId: string;
  readonly tvDeviceId: string;
  readonly dataSubjectRequestId: string;
}

export async function insertPaperwork(
  tx: TenantTx,
  context: {
    readonly clinicId: ClinicId;
    readonly tag: string;
    readonly team: TeamRows;
    readonly patientId: string;
    readonly appointmentId: string;
    readonly encounterId: string;
    readonly tokens: ClinicGraphTokens;
  },
): Promise<PaperworkRows> {
  const { clinicId, tag, team, patientId, encounterId, tokens } = context;
  const documentId = generateUuidV7();
  await tx.insert(clinicalDocuments).values({
    id: documentId,
    encounterId,
    patientId,
    professionalId: team.doctor.professionalId,
    documentType: "MEDICAL_CERTIFICATE",
    verificationCode: tokens.verificationCode,
    payload: { schemaVersion: 1, body: `Atestado ${tag}`, releasedForReception: true },
  });
  // The accepted issuance request that issued it (review I1).
  await tx.insert(documentIssuanceRequests).values({
    idempotencyKey: generateUuidV7(),
    requestedByUserId: team.doctor.userId,
    encounterId,
    requestSha256: sha256Hex(`issuance ${tag}`),
    documentIds: [documentId],
  });
  await tx.insert(clinicalDocumentFiles).values({
    documentId,
    kind: "ISSUED_PDF",
    storageBucket: "documents",
    storageKey: `clinics/${clinicId}/documents/${documentId}.pdf`,
    sha256: sha256Hex(documentId),
    byteSize: 1024,
  });
  const shareLinkId = generateUuidV7();
  await tx.insert(documentShareLinks).values({
    id: shareLinkId,
    documentId,
    tokenHash: sha256Hex(tokens.share),
    createdByUserId: team.doctor.userId,
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
  const attachmentId = generateUuidV7();
  await tx.insert(attachments).values({
    id: attachmentId,
    patientId,
    encounterId,
    category: "EXTERNAL_EXAM",
    fileName: `exame-${tag}.pdf`,
    mimeType: "application/pdf",
    sizeBytes: 1024,
    storageBucket: "attachments",
    storageKey: `clinics/${clinicId}/attachments/${attachmentId}.pdf`,
    sha256Checksum: sha256Hex(attachmentId),
    uploadedBy: team.secretaryUserId,
  });
  const consentTermId = generateUuidV7();
  await tx.insert(consentTerms).values({
    id: consentTermId,
    patientId,
    encounterId,
    professionalId: team.doctor.professionalId,
    templateKey: "TCLE_GERAL",
    title: `Termo ${tag}`,
    bodyText: `Texto do termo ${tag}.`,
    tokenHash: hashConsentToken(tokens.consent),
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
  const referralId = generateUuidV7();
  await tx.insert(internalReferrals).values({
    id: referralId,
    patientId,
    sourceEncounterId: encounterId,
    fromProfessionalId: team.doctor.professionalId,
    targetSpecialtyId: team.psychologySpecialtyId,
    kind: "INTERNAL_REFERRAL",
    notes: `Encaminhamento ${tag}`,
  });
  const templateId = generateUuidV7();
  await tx.insert(clinicalTemplates).values({
    id: templateId,
    professionalId: team.doctor.professionalId,
    category: "SOAP_SNIPPET",
    scope: "CLINIC",
    title: `Modelo ${tag}`,
    trigger: "iso",
    content: { section: "S", text: `Modelo ${tag}` },
  });
  const examOrderId = generateUuidV7();
  await tx.insert(examOrders).values({
    id: examOrderId,
    patientId,
    encounterId,
    requestedByProfessionalId: team.doctor.professionalId,
    examName: `Exame ${tag}`,
  });
  const servicePriceId = generateUuidV7();
  await tx.insert(servicePrices).values({
    id: servicePriceId,
    name: `Consulta ${tag}`,
    specialtyId: team.specialtyId,
    amountCents: 15_000,
  });
  const paymentId = generateUuidV7();
  await tx.insert(payments).values({
    id: paymentId,
    receiptNumber: `REC-ISO-${uniqueSuffix()}`,
    patientId,
    appointmentId: context.appointmentId,
    encounterId,
    serviceName: `Consulta ${tag}`,
    amountCents: 15_000,
    paymentMethod: "PIX",
    receivedByUserId: team.secretaryUserId,
  });
  const scheduleBlockId = generateUuidV7();
  const today = formatDateInClinicTimezone(new Date());
  await tx.insert(scheduleBlocks).values({
    id: scheduleBlockId,
    professionalId: team.doctor.professionalId,
    startDate: today,
    endDate: today,
    startTime: "18:00",
    endTime: "19:00",
    reason: `Bloqueio ${tag}`,
    createdByUserId: team.adminUserId,
  });
  const tvDeviceId = generateUuidV7();
  await tx.insert(tvDisplayDevices).values({
    id: tvDeviceId,
    deviceTokenHash: hashTvDeviceToken(tokens.tvDevice),
    label: `TV ${tag}`,
    status: "PAIRED",
    pairingExpiresAt: new Date(Date.now() + 10 * 60_000),
    pairedByUserId: team.adminUserId,
    pairedAt: new Date(),
  });
  await tx
    .insert(productTourProgress)
    .values({ userId: team.adminUserId, outcome: "COMPLETED", tourVersion: 1 });
  // The patient's acknowledgement of the privacy notice, recorded at the reception.
  await tx.insert(patientPrivacyRecords).values({
    patientId,
    subject: "PRIVACY_NOTICE",
    action: "ACKNOWLEDGED",
    textVersion: PRIVACY_TEXT_VERSION,
    channel: "RECEPTION",
    declarant: "PATIENT",
    recordedByUserId: team.secretaryUserId,
  });
  const dataSubjectRequestId = generateUuidV7();
  await tx.insert(dataSubjectRequests).values({
    id: dataSubjectRequestId,
    patientId,
    rightType: "CONFIRMATION_ACCESS",
    status: "OPEN",
    requestNotes: `Solicitação LGPD ${tag}`,
    createdByUserId: team.adminUserId,
  });
  return {
    documentId,
    shareLinkId,
    attachmentId,
    consentTermId,
    referralId,
    templateId,
    examOrderId,
    servicePriceId,
    paymentId,
    scheduleBlockId,
    tvDeviceId,
    dataSubjectRequestId,
  };
}
