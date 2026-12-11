import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { clinicalDocuments, professionals, users } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  chartAccessAuditMetadata,
  openEncounterChart,
  openPatientChart,
} from "@/lib/clinical/chart-access";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { recordAccessDenied, resolveActorRole } from "./document-issuer";
import {
  listClinicalDocumentsFilterSchema,
  persistedDocumentPayloadSchema,
} from "./document-schemas";
import type { ListClinicalDocumentsFilter, PersistedDocumentPayload } from "./document-schemas";
import { resolveDocumentTitlePt } from "./pdf-renderer";

const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

export interface ClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly documentType: ClinicalDocumentType;
  readonly verificationCode: string;
  readonly releasedForReception: boolean;
  readonly pdfSha256: string | null;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
  readonly payload: PersistedDocumentPayload;
}

export interface ReceptionClinicalDocumentSummary {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly documentType: ClinicalDocumentType;
  readonly title: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly releasedForReception: true;
  readonly professionalName: string;
}

export type ClinicalDocumentListItem = ClinicalDocumentSummary | ReceptionClinicalDocumentSummary;

/**
 * The chart a physician opens to read or act on an issued medical document (spec 03, ticket 20);
 * `null` for reception (released documents only) and for a psychology declaration, which keep
 * their own rules.
 */
export async function openDocumentChart(
  tx: TenantTx,
  actor: AuthActor,
  document: Pick<ClinicalDocument, "documentType" | "patientId">,
): Promise<PatientChart | null> {
  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  return isDoctor && document.documentType !== "PSYCHOLOGY_DECLARATION"
    ? openPatientChart(tx, actor, document.patientId)
    : null;
}

/**
 * Lists clinical documents filtered by `patientId` and/or `encounterId`.
 *
 * RBAC:
 * - `DOCTOR` (active CRM): reads medical documents only (never `PSYCHOLOGY_DECLARATION`), of one
 *   patient through the chart: 403 `CHART_ACCESS_REASON_REQUIRED` without a basis, and nothing
 *   without a patient or encounter filter.
 * - `PSYCHOLOGIST` (active CRP): reads own `PSYCHOLOGY_DECLARATION` documents only.
 * - `SECRETARY` (non-clinical): reads ONLY non-psychology documents explicitly marked
 *   `releasedForReception: true` and not revoked, projecting ONLY safe metadata (never
 *   clinical `body` or `payload`).
 * - `ADMIN` (without clinical/secretary role): denied (403 + `ACCESS_DENIED` audit log).
 */
export async function listClinicalDocuments(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListClinicalDocumentsFilter,
  clientMeta: RequestClientMetadata,
): Promise<readonly ClinicalDocumentListItem[]> {
  const parsedFilters = listClinicalDocumentsFilterSchema.parse(filters);

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");
  const isSecretary = hasRole(actor, "SECRETARY");

  if (!isDoctor && !isPsychologist && !isSecretary) {
    await recordAccessDenied(
      scope,
      actor,
      "clinical_documents",
      null,
      parsedFilters.patientId ?? null,
      clientMeta,
      "Only authorized clinical professionals or reception staff may list clinical documents",
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "read",
      userMessagePtBr:
        "Acesso negado: apenas profissionais de saúde ou recepção autorizada podem listar documentos clínicos.",
    });
  }

  return scope.run(async (tx) => {
    // Reception listing: strictly non-psychology, releasedForReception=true, non-revoked, safe metadata only
    if (isSecretary && !isDoctor && !isPsychologist) {
      const receptionConditions: SQL[] = [
        inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]),
        ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"),
        isNull(clinicalDocuments.revokedAt),
      ];

      if (parsedFilters.patientId !== undefined) {
        receptionConditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
      }
      if (parsedFilters.encounterId !== undefined) {
        receptionConditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
      }

      const rows = await tx
        .select({
          id: clinicalDocuments.id,
          encounterId: clinicalDocuments.encounterId,
          patientId: clinicalDocuments.patientId,
          documentType: clinicalDocuments.documentType,
          verificationCode: clinicalDocuments.verificationCode,
          issuedAt: clinicalDocuments.issuedAt,
          payload: clinicalDocuments.payload,
          professionalName: users.fullName,
        })
        .from(clinicalDocuments)
        .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(and(...receptionConditions))
        .orderBy(desc(clinicalDocuments.issuedAt));

      const releasedItems: ReceptionClinicalDocumentSummary[] = [];
      for (const row of rows) {
        const parsedPayload = persistedDocumentPayloadSchema.parse(row.payload);
        if (parsedPayload.releasedForReception !== true) {
          continue;
        }
        releasedItems.push({
          id: row.id,
          encounterId: row.encounterId,
          patientId: row.patientId,
          documentType: row.documentType,
          title: parsedPayload.title ?? resolveDocumentTitlePt(row.documentType, parsedPayload),
          verificationCode: row.verificationCode,
          issuedAt: row.issuedAt,
          releasedForReception: true,
          professionalName: row.professionalName,
        });
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "DOCUMENT_LISTED",
        resourceType: "clinical_documents",
        resourceId: null,
        patientId: parsedFilters.patientId ?? null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          encounterId: parsedFilters.encounterId ?? null,
          receptionReleasedOnly: true,
          resultCount: releasedItems.length,
        },
      });

      return releasedItems;
    }

    const conditions: SQL[] = [];

    if (parsedFilters.patientId !== undefined) {
      conditions.push(eq(clinicalDocuments.patientId, parsedFilters.patientId));
    }
    if (parsedFilters.encounterId !== undefined) {
      conditions.push(eq(clinicalDocuments.encounterId, parsedFilters.encounterId));
    }

    // A physician reads one patient's documents, through the chart (spec 03, ticket 20); the
    // psychologist keeps the CRP rule below: only the declarations they issued.
    const chart = !isDoctor
      ? null
      : parsedFilters.patientId !== undefined
        ? await openPatientChart(tx, actor, parsedFilters.patientId)
        : parsedFilters.encounterId !== undefined
          ? await openEncounterChart(tx, actor, parsedFilters.encounterId)
          : undefined;
    if (chart === undefined) {
      return [];
    }
    if (chart !== null) {
      conditions.push(eq(clinicalDocuments.patientId, chart.patientId));
    }

    if (isPsychologist && !isDoctor) {
      // Strict CFP/CRP isolation: psychologist sees ONLY their own psychology declarations
      if (actor.professionalId === null) {
        throw new AuthorizationError({
          actorId: actor.userId,
          resource: "psychology_documents",
          action: "read",
          userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
        });
      }
      conditions.push(eq(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
      conditions.push(eq(clinicalDocuments.professionalId, actor.professionalId));
    } else {
      // Physicians never see psychology declarations (CFP/CRP isolation)
      conditions.push(inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]));
      conditions.push(ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"));
    }

    const rows = await tx
      .select()
      .from(clinicalDocuments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(clinicalDocuments.issuedAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DOCUMENT_LISTED",
      resourceType: "clinical_documents",
      resourceId: null,
      patientId: chart?.patientId ?? parsedFilters.patientId ?? null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId: parsedFilters.encounterId ?? null,
        resultCount: rows.length,
        ...chartAccessAuditMetadata(chart),
      },
    });

    return rows.map((row) => {
      const parsedPayload = persistedDocumentPayloadSchema.parse(row.payload);
      return {
        id: row.id,
        encounterId: row.encounterId,
        patientId: row.patientId,
        professionalId: row.professionalId,
        documentType: row.documentType,
        verificationCode: row.verificationCode,
        releasedForReception: parsedPayload.releasedForReception,
        pdfSha256: row.pdfSha256,
        issuedAt: row.issuedAt,
        revokedAt: row.revokedAt,
        revocationReason: row.revocationReason,
        payload: parsedPayload,
      };
    });
  });
}
