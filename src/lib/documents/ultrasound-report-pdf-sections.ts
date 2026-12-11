import type { PdfDocumentPayload } from "./pdf-renderer";
import { formatDatePtBr } from "./pdf-patient-formatting";

/** A titled block of the document body. */
export interface BodySection {
  readonly heading?: string;
  readonly lines: readonly string[];
}

function normalizeFindingsLines(
  findings: string | readonly string[] | undefined,
): string[] {
  if (findings === undefined) {
    return [];
  }
  if (typeof findings === "string") {
    const trimmed = findings.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  return findings.map((item) => item.trim()).filter((item) => item.length > 0);
}

/** The body of a laudo de ultrassonografia: exam, technique, findings and impression. */
export function buildUltrasoundReportSections(payload: PdfDocumentPayload): BodySection[] {
  const sections: BodySection[] = [];
  const trimmedBody = payload.body.trim();

  if (payload.examTitle !== undefined && payload.examTitle.trim().length > 0) {
    sections.push({ heading: "Exame", lines: [payload.examTitle.trim()] });
  }
  if (payload.examDate !== undefined && payload.examDate.trim().length > 0) {
    sections.push({
      heading: "Data de Realização do Exame",
      lines: [formatDatePtBr(payload.examDate)],
    });
  }
  if (payload.equipment !== undefined && payload.equipment.trim().length > 0) {
    sections.push({
      heading: "Equipamento / Transdutor",
      lines: [payload.equipment.trim()],
    });
  }
  if (
    payload.requestingPhysician !== undefined &&
    payload.requestingPhysician.trim().length > 0
  ) {
    sections.push({
      heading: "Médico Solicitante",
      lines: [payload.requestingPhysician.trim()],
    });
  }
  if (
    payload.clinicalIndication !== undefined &&
    payload.clinicalIndication.trim().length > 0
  ) {
    sections.push({
      heading: "Indicação Clínica",
      lines: [payload.clinicalIndication.trim()],
    });
  }
  if (payload.technique !== undefined && payload.technique.trim().length > 0) {
    sections.push({ heading: "Técnica", lines: [payload.technique.trim()] });
  }

  const findingLines = normalizeFindingsLines(payload.findings);
  if (findingLines.length > 0) {
    sections.push({ heading: "Achados", lines: findingLines });
  }

  const trimmedImpression = payload.impression?.trim() ?? "";
  const bodyDuplicatesStructured =
    trimmedBody.length > 0 &&
    (findingLines.includes(trimmedBody) || trimmedBody === trimmedImpression);

  if (trimmedBody.length > 0 && !bodyDuplicatesStructured) {
    sections.push({
      heading: findingLines.length > 0 ? "Descrição Complementar" : "Descrição do Exame",
      lines: [trimmedBody],
    });
  }

  if (trimmedImpression.length > 0) {
    sections.push({ heading: "Impressão Diagnóstica", lines: [trimmedImpression] });
  }
  return sections;
}
