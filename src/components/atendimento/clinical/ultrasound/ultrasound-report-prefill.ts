import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { ultrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-catalog";
import { ultrasoundReportText } from "@/lib/clinical/ultrasound/report-evaluation";
import { isVersionedPayload } from "@/lib/clinical/versioned-payload";

/** The structured fields of an `ULTRASOUND_REPORT` document, as "Importar do laudo" fills them. */
export interface UltrasoundDocumentPrefill {
  readonly title: string;
  readonly examTitle: string;
  readonly clinicalIndication: string;
  readonly equipment: string;
  readonly findings: string[];
  readonly impression: string;
  readonly observations: string;
}

const DEFAULT_TITLE = "Laudo de Ultrassonografia";

/**
 * The report PDF's fields from the prontuário's ultrasound payload: for v2, the generic text of its
 * exam definition (regions, values, computed values and chosen categories, spec 04, D8); for v1,
 * its free regions as before. `null` when the payload is not an ultrasound report.
 */
export function ultrasoundDocumentPrefill(
  payload: SpecialtyPayload,
): UltrasoundDocumentPrefill | null {
  if (payload.specialty !== "ULTRASSONOGRAFIA") {
    return null;
  }
  if (isVersionedPayload(payload)) {
    const { values } = payload;
    const definition = ultrasoundExamDefinition(values.examTemplateKey, values.examTemplateVersion);
    if (definition === undefined) {
      return null;
    }
    const text = ultrasoundReportText(definition, values);
    return {
      title: text.examTitle,
      examTitle: text.examTitle,
      clinicalIndication: values.clinicalIndication ?? "",
      equipment: values.equipment ?? "",
      findings: text.findings,
      impression: text.impression ?? "",
      observations: "",
    };
  }
  const equipment = [payload.equipment, payload.probe]
    .filter(
      (value): value is string => value !== null && value !== undefined && value.trim().length > 0,
    )
    .join(" • ");
  return {
    title: payload.examType.trim() || DEFAULT_TITLE,
    examTitle: payload.examType.trim(),
    clinicalIndication: payload.clinicalIndication ?? "",
    equipment,
    findings: payload.findingsByRegion
      .map((item) => {
        const region = item.region.trim();
        const description = item.description.trim();
        return region.length > 0 && description.length > 0
          ? `${region}: ${description}`
          : description || region;
      })
      .filter((line) => line.length > 0),
    impression: payload.conclusion ?? "",
    observations: payload.recommendations ?? "",
  };
}
