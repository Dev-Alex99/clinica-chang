import { and, desc, eq, inArray } from "drizzle-orm";
import { lockExamOrder } from "@/db/row-locks";
import {
  attachments,
  clinicalDocuments,
  encounters,
  examOrders,
  patients,
  professionals,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import { ClinicalValidationError } from "./clinical-service";
import {
  createExamOrderSchema,
  ExamOrderAlreadyReviewedError,
  examOrderIdParamSchema,
  ExamOrderNotFoundError,
  listExamOrdersQuerySchema,
  updateExamOrderSchema,
} from "./exam-order-schemas";
import type {
  CreateExamOrderInput,
  ExamOrderAttachmentMetadata,
  ExamOrderDetail,
  ListExamOrdersInput,
  UpdateExamOrderInput,
} from "./exam-order-schemas";
import { examOrderHasCriticalValues, selectCurrentCriticalAnalyteCodes } from "./exam-result-entry";
import {
  CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
  CRITICAL_VALUES_NOT_ACKNOWLEDGED,
} from "./lab-critical-values";

export {
  createExamOrderSchema,
  ExamOrderAlreadyReviewedError,
  examOrderIdParamSchema,
  ExamOrderNotFoundError,
  listExamOrdersQuerySchema,
  updateExamOrderSchema,
};
export type {
  CreateExamOrderInput,
  ExamOrderAttachmentMetadata,
  ExamOrderDetail,
  ListExamOrdersInput,
  UpdateExamOrderInput,
};

const RECEPTION_VISIBLE_STATUSES = ["PENDING", "RESULT_RECEIVED"] as const;

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function isDoctorWithActiveCrm(actor: AuthActor): boolean {
  return hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
}

function isReceptionOnlyActor(actor: AuthActor): boolean {
  return !isDoctorWithActiveCrm(actor) && hasRole(actor, "SECRETARY");
}

function redactForReception(detail: ExamOrderDetail): ExamOrderDetail {
  return {
    ...detail,
    clinicalIndication: null,
    resultSummary: null,
    resultClassification: null,
    hasCriticalValues: false,
  };
}

async function loadExamOrderDetail(
  dbOrTx: TenantTx,
  examOrderId: string,
): Promise<ExamOrderDetail> {
  const [row] = await dbOrTx
    .select({
      order: examOrders,
      requestedByProfessionalName: users.fullName,
      attachmentId: attachments.id,
      attachmentFileName: attachments.fileName,
      attachmentMimeType: attachments.mimeType,
      hasCriticalValues: examOrderHasCriticalValues(dbOrTx),
    })
    .from(examOrders)
    .innerJoin(professionals, eq(examOrders.requestedByProfessionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .leftJoin(attachments, eq(examOrders.resultAttachmentId, attachments.id))
    .where(eq(examOrders.id, examOrderId))
    .limit(1);

  if (row === undefined) {
    throw new ExamOrderNotFoundError(examOrderId);
  }

  const resultAttachment: ExamOrderAttachmentMetadata | null =
    row.attachmentId !== null && row.attachmentFileName !== null && row.attachmentMimeType !== null
      ? {
          id: row.attachmentId,
          fileName: row.attachmentFileName,
          mimeType: row.attachmentMimeType,
        }
      : null;

  return {
    ...row.order,
    requestedByProfessionalName: row.requestedByProfessionalName,
    resultAttachment,
    hasCriticalValues: row.hasCriticalValues,
  };
}

/**
 * Lists exam orders for a patient.
 * - `DOCTOR` (CRM) receives full clinical exam order records.
 * - `SECRETARY` receives ONLY `PENDING` and `RESULT_RECEIVED` orders with clinical
 *   indication and clinical interpretation fields redacted so reception can attach lab PDFs.
 * - `PSYCHOLOGIST`, `ADMIN`-only and inactive users receive 403 AuthorizationError.
 * - Writes a fail-closed `EXAM_ORDERS_VIEWED` audit event.
 */
export async function listExamOrders(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: ListExamOrdersInput,
  clientMeta?: RequestClientMetadata,
): Promise<readonly ExamOrderDetail[]> {
  const clinicalAccess = isDoctorWithActiveCrm(actor);
  const receptionOnly = isReceptionOnlyActor(actor);

  if (actor.isActive === false || (!clinicalAccess && !receptionOnly)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "read",
      userMessagePtBr: "Acesso negado para visualizar pedidos de exames.",
    });
  }

  const parsed = listExamOrdersQuerySchema.parse(rawQuery);

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, parsed.patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(parsed.patientId);
    }
    // A doctor needs chart access (spec 03, D5); reception keeps its redacted, attach-only view.
    const chart = clinicalAccess ? await openPatientChart(tx, actor, parsed.patientId) : null;

    const conditions = [eq(examOrders.patientId, parsed.patientId)];

    if (receptionOnly) {
      conditions.push(inArray(examOrders.status, [...RECEPTION_VISIBLE_STATUSES]));
    }

    if (parsed.status !== undefined) {
      conditions.push(eq(examOrders.status, parsed.status));
    }

    const rows = await tx
      .select({
        order: examOrders,
        requestedByProfessionalName: users.fullName,
        attachmentId: attachments.id,
        attachmentFileName: attachments.fileName,
        attachmentMimeType: attachments.mimeType,
        hasCriticalValues: examOrderHasCriticalValues(tx),
      })
      .from(examOrders)
      .innerJoin(professionals, eq(examOrders.requestedByProfessionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .leftJoin(attachments, eq(examOrders.resultAttachmentId, attachments.id))
      .where(and(...conditions))
      .orderBy(desc(examOrders.createdAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "EXAM_ORDERS_VIEWED",
      resourceType: "exam_order",
      resourceId: null,
      patientId: parsed.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        resultCount: rows.length,
        statusFilter: parsed.status ?? null,
        restrictedView: receptionOnly,
        ...chartAccessAuditMetadata(chart),
      },
    });

    return rows.map((row) => {
      const resultAttachment: ExamOrderAttachmentMetadata | null =
        row.attachmentId !== null &&
        row.attachmentFileName !== null &&
        row.attachmentMimeType !== null
          ? {
              id: row.attachmentId,
              fileName: row.attachmentFileName,
              mimeType: row.attachmentMimeType,
            }
          : null;

      const detail: ExamOrderDetail = {
        ...row.order,
        requestedByProfessionalName: row.requestedByProfessionalName,
        resultAttachment,
        hasCriticalValues: row.hasCriticalValues,
      };

      return receptionOnly ? redactForReception(detail) : detail;
    });
  });
}

/**
 * Creates a new `PENDING` exam order.
 * Restricted to `DOCTOR` with active CRM registration.
 * Executes insert + `EXAM_ORDER_CREATED` audit log atomically (fail-closed).
 */
export async function createExamOrder(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateExamOrderInput,
  clientMeta?: RequestClientMetadata,
): Promise<ExamOrderDetail> {
  if (!isDoctorWithActiveCrm(actor) || actor.professionalId === null) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "create",
      userMessagePtBr: "Apenas médicos com registro CRM ativo podem solicitar exames.",
    });
  }

  const requestedByProfessionalId = actor.professionalId;
  const parsed = createExamOrderSchema.parse(rawInput);

  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, parsed.patientId);

    if (parsed.encounterId !== undefined && parsed.encounterId !== null) {
      const [encounter] = await tx
        .select({ id: encounters.id, patientId: encounters.patientId })
        .from(encounters)
        .where(eq(encounters.id, parsed.encounterId))
        .limit(1);

      if (encounter === undefined || encounter.patientId !== parsed.patientId) {
        throw new ClinicalValidationError(
          "Atendimento informado não encontrado para este paciente.",
        );
      }
    }

    if (parsed.sourceDocumentId !== undefined && parsed.sourceDocumentId !== null) {
      const [sourceDocument] = await tx
        .select({ patientId: clinicalDocuments.patientId })
        .from(clinicalDocuments)
        .where(eq(clinicalDocuments.id, parsed.sourceDocumentId))
        .limit(1);

      if (sourceDocument === undefined || sourceDocument.patientId !== parsed.patientId) {
        throw new ClinicalValidationError("Documento de origem não encontrado para este paciente.");
      }
    }

    const examOrderId = generateUuidV7();
    const [created] = await tx
      .insert(examOrders)
      .values({
        id: examOrderId,
        patientId: chart.patientId,
        encounterId: parsed.encounterId ?? null,
        sourceDocumentId: parsed.sourceDocumentId ?? null,
        requestedByProfessionalId,
        examName: parsed.examName,
        examCategory: parsed.examCategory ?? null,
        clinicalIndication: parsed.clinicalIndication ?? null,
        status: "PENDING",
        recordedByUserId: actor.userId,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Exam order insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "EXAM_ORDER_CREATED",
      resourceType: "exam_order",
      resourceId: created.id,
      patientId: parsed.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        status: created.status,
        hasEncounter: created.encounterId !== null,
        hasCategory: created.examCategory !== null,
      },
    });

    return loadExamOrderDetail(tx, created.id);
  });
}

/**
 * Updates an exam order:
 * - `DOCTOR` (CRM): can record results (`resultSummary`, `resultClassification`,
 *   `resultDate`, `resultAttachmentId`), marking `status = 'REVIEWED'`,
 *   `reviewedByProfessionalId = actor.professionalId`, `reviewedAt = now`;
 *   or cancel the order (`status = 'CANCELLED'`).
 * - `SECRETARY`: can ONLY attach an incoming lab PDF (`resultAttachmentId`),
 *   marking `status = 'RESULT_RECEIVED'`. Cannot cancel, review, or write clinical interpretations.
 * - Executes update + `EXAM_ORDER_UPDATED` audit log atomically (fail-closed).
 */
export async function updateExamOrder(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  rawInput: UpdateExamOrderInput,
  clientMeta?: RequestClientMetadata,
): Promise<ExamOrderDetail> {
  const isDoctor = isDoctorWithActiveCrm(actor);
  const isSecretary = !isDoctor && hasRole(actor, "SECRETARY");

  if (actor.isActive === false || (!isDoctor && !isSecretary)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "medical_documents",
      action: "update",
      userMessagePtBr: "Acesso negado para atualizar pedido de exame.",
    });
  }

  const examOrderId = examOrderIdParamSchema.parse(rawId);
  const parsed = updateExamOrderSchema.parse(rawInput);

  if (isSecretary) {
    const attemptedForbiddenClinicalField =
      parsed.resultSummary !== undefined ||
      parsed.resultClassification !== undefined ||
      parsed.acknowledgeCriticalValues !== undefined ||
      parsed.status === "CANCELLED" ||
      parsed.status === "REVIEWED";

    if (attemptedForbiddenClinicalField) {
      throw new AuthorizationError({
        actorId: actor.userId,
        resource: "medical_documents",
        action: "update",
        userMessagePtBr: "A recepção pode apenas anexar o PDF de resultado de exame recebido.",
      });
    }

    if (parsed.resultAttachmentId === undefined || parsed.resultAttachmentId === null) {
      throw new ClinicalValidationError(
        "Informe o anexo do resultado do exame para registrar o recebimento.",
      );
    }
  }

  return scope.run(async (tx) => {
    const existing = await lockExamOrder(tx, examOrderId);

    if (existing === null) {
      throw new ExamOrderNotFoundError(examOrderId);
    }
    // Reception only attaches a lab PDF; a physician reviews through the chart (spec 03, ticket 20).
    const chart = isDoctor ? await openPatientChart(tx, actor, existing.patientId) : null;

    if (existing.status === "CANCELLED") {
      throw new ClinicalValidationError("Pedido de exame cancelado não pode ser alterado.");
    }

    if (isSecretary && existing.status === "REVIEWED") {
      throw new ClinicalValidationError(
        "Pedido de exame já revisado pelo médico não pode ser alterado pela recepção.",
      );
    }

    if (parsed.resultAttachmentId !== undefined && parsed.resultAttachmentId !== null) {
      const [attachment] = await tx
        .select({ id: attachments.id, patientId: attachments.patientId })
        .from(attachments)
        .where(eq(attachments.id, parsed.resultAttachmentId))
        .limit(1);

      if (attachment === undefined || attachment.patientId !== existing.patientId) {
        throw new ClinicalValidationError("Anexo de resultado não encontrado para este paciente.");
      }
    }

    const now = new Date();
    const updateValues: Partial<typeof examOrders.$inferInsert> = {
      updatedAt: now,
      recordedByUserId: actor.userId,
    };
    const updatedFields: string[] = [];
    let acknowledgedCriticalAnalyteCodes: readonly string[] = [];

    const assign = <K extends keyof typeof examOrders.$inferInsert>(
      key: K,
      value: (typeof examOrders.$inferInsert)[K],
    ): void => {
      updateValues[key] = value;
      updatedFields.push(String(key));
    };

    if (chart === null) {
      // Reception (`isSecretary`): only the result's arrival.
      assign("resultAttachmentId", parsed.resultAttachmentId ?? null);
      if (parsed.resultDate !== undefined) {
        assign("resultDate", parsed.resultDate);
      }
      assign("status", "RESULT_RECEIVED");
    } else if (parsed.status === "CANCELLED") {
      assign("status", "CANCELLED");
    } else {
      const hasResultEdits =
        parsed.resultSummary !== undefined ||
        parsed.resultClassification !== undefined ||
        parsed.resultDate !== undefined ||
        parsed.resultAttachmentId !== undefined;

      if (existing.status === "REVIEWED" && !hasResultEdits) {
        throw new ExamOrderAlreadyReviewedError(examOrderId);
      }

      // Read active critical values under the order's row lock (T-LAB-6).
      const criticalAnalyteCodes = await selectCurrentCriticalAnalyteCodes(tx, examOrderId);
      if (criticalAnalyteCodes.length > 0) {
        if (parsed.acknowledgeCriticalValues !== true) {
          throw new ClinicalValidationError(
            CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
            `Exam order ${examOrderId} has active critical values requiring acknowledgment`,
            CRITICAL_VALUES_NOT_ACKNOWLEDGED,
          );
        }
        acknowledgedCriticalAnalyteCodes = criticalAnalyteCodes;
      }

      if (parsed.resultSummary !== undefined) {
        assign("resultSummary", parsed.resultSummary);
      }
      if (parsed.resultClassification !== undefined) {
        assign("resultClassification", parsed.resultClassification);
      }
      if (parsed.resultDate !== undefined) {
        assign("resultDate", parsed.resultDate);
      }
      if (parsed.resultAttachmentId !== undefined) {
        assign("resultAttachmentId", parsed.resultAttachmentId);
      }

      assign("status", "REVIEWED");
      assign("reviewedByProfessionalId", actor.professionalId);
      assign("reviewedAt", now);
    }

    const [updated] = await tx
      .update(examOrders)
      .set(updateValues)
      .where(eq(examOrders.id, examOrderId))
      .returning();

    if (updated === undefined) {
      throw new ExamOrderNotFoundError(examOrderId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "EXAM_ORDER_UPDATED",
      resourceType: "exam_order",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        previousStatus: existing.status,
        status: updated.status,
        updatedFields,
        ...(acknowledgedCriticalAnalyteCodes.length > 0
          ? {
              criticalValuesAcknowledged: true,
              criticalAnalyteCodes: acknowledgedCriticalAnalyteCodes,
            }
          : {}),
      },
    });

    const detail = await loadExamOrderDetail(tx, updated.id);
    return isSecretary ? redactForReception(detail) : detail;
  });
}
