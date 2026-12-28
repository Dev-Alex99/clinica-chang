import { desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { attachments, examOrders, professionals, users } from "@/db/schema";
import type { ExamOrderStatus, ExamResultClassification } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { examOrderHasCriticalValues } from "@/lib/clinical/exam-result-entry";
import { formatDateTimeBahiaPtBr } from "@/lib/documents/pdf-renderer";

const EXAM_STATUS_PT: Readonly<Record<ExamOrderStatus, string>> = {
  PENDING: "Pendente",
  RESULT_RECEIVED: "Resultado recebido",
  REVIEWED: "Revisado pelo médico",
  CANCELLED: "Cancelado",
};

const EXAM_CLASSIFICATION_PT: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "Normal",
  ABNORMAL: "Alterado",
  INCONCLUSIVE: "Inconclusivo",
};

export interface ExportExamOrderItem {
  readonly id: string;
  readonly examName: string;
  readonly examCategory: string | null;
  readonly clinicalIndication: string | null;
  readonly status: ExamOrderStatus;
  readonly resultSummary: string | null;
  readonly resultClassification: ExamResultClassification | null;
  readonly resultDate: string | null;
  readonly createdAt: Date;
  readonly reviewedAt: Date | null;
  readonly reviewedByName: string | null;
  readonly requestedByName: string;
  readonly attachmentFileName: string | null;
  readonly hasCriticalValues: boolean;
}

function formatDatePtBr(rawDate: string): string {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Loads a patient's exam orders for the integral medical record export, newest first. */
export async function loadExportExamOrders(
  tx: TenantTx,
  patientId: string,
): Promise<readonly ExportExamOrderItem[]> {
  const reviewerProf = alias(professionals, "reviewer_prof");
  const reviewerUser = alias(users, "reviewer_user");

  return tx
    .select({
      id: examOrders.id,
      examName: examOrders.examName,
      examCategory: examOrders.examCategory,
      clinicalIndication: examOrders.clinicalIndication,
      status: examOrders.status,
      resultSummary: examOrders.resultSummary,
      resultClassification: examOrders.resultClassification,
      resultDate: examOrders.resultDate,
      createdAt: examOrders.createdAt,
      reviewedAt: examOrders.reviewedAt,
      reviewedByName: reviewerUser.fullName,
      requestedByName: users.fullName,
      attachmentFileName: attachments.fileName,
      hasCriticalValues: examOrderHasCriticalValues(tx),
    })
    .from(examOrders)
    .innerJoin(professionals, eq(examOrders.requestedByProfessionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .leftJoin(reviewerProf, eq(examOrders.reviewedByProfessionalId, reviewerProf.id))
    .leftJoin(reviewerUser, eq(reviewerProf.userId, reviewerUser.id))
    .leftJoin(attachments, eq(examOrders.resultAttachmentId, attachments.id))
    .where(eq(examOrders.patientId, patientId))
    .orderBy(desc(examOrders.createdAt));
}

/** Formats one exam order's pt-BR header and detail line for Section 6 of the export PDF. */
export function describeExportExamOrder(exam: ExportExamOrderItem): {
  readonly header: string;
  readonly detail: string;
} {
  const catPart = exam.examCategory !== null ? ` (${exam.examCategory})` : "";
  const header = `• ${exam.examName}${catPart} — Status: ${EXAM_STATUS_PT[exam.status]}`;
  const details: string[] = [
    `Solicitado por ${exam.requestedByName} em ${formatDateTimeBahiaPtBr(exam.createdAt)}`,
  ];
  if (exam.clinicalIndication !== null && exam.clinicalIndication.trim().length > 0) {
    details.push(`Indicação: ${exam.clinicalIndication.trim()}`);
  }
  if (exam.resultDate !== null) {
    details.push(`Data do resultado: ${formatDatePtBr(exam.resultDate)}`);
  }
  if (exam.resultClassification !== null) {
    details.push(`Classificação: ${EXAM_CLASSIFICATION_PT[exam.resultClassification]}`);
  }
  if (exam.resultSummary !== null && exam.resultSummary.trim().length > 0) {
    details.push(`Resumo do resultado: ${exam.resultSummary.trim()}`);
  }
  if (exam.attachmentFileName !== null) {
    details.push(`Anexo: ${exam.attachmentFileName}`);
  }
  if (
    exam.status === "REVIEWED" &&
    exam.hasCriticalValues &&
    exam.reviewedByName !== null &&
    exam.reviewedAt !== null
  ) {
    details.push(
      `Valor crítico ciente: ${exam.reviewedByName} em ${formatDateTimeBahiaPtBr(exam.reviewedAt)}`,
    );
  }
  return {
    header,
    detail: `  ${details.join("  |  ")}`,
  };
}
