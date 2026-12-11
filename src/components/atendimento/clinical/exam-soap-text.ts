import { formatBirthDatePtBr } from "./types";
import { CLASSIFICATION_LABELS } from "./exam-results/exam-order-dto";
import type { ExamOrderDto } from "./exam-results/exam-order-dto";

/** An exam result as one line of SOAP text. */
export function formatExamForSoap(exam: ExamOrderDto): string {
  const datePart =
    exam.resultDate !== null && exam.resultDate.trim().length > 0
      ? ` (${formatBirthDatePtBr(exam.resultDate)})`
      : "";
  const classificationPart =
    exam.resultClassification !== null
      ? ` — ${CLASSIFICATION_LABELS[exam.resultClassification]}`
      : "";
  const summaryPart =
    exam.resultSummary !== null && exam.resultSummary.trim().length > 0
      ? `: ${exam.resultSummary.trim()}`
      : "";

  return `Exame — ${exam.examName}${datePart}${classificationPart}${summaryPart}`;
}
