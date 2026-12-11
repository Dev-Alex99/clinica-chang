import type { z } from "zod";
import { persistedDocumentPayloadSchema } from "./document-schemas";
import type { createClinicalDocumentSchema, PersistedDocumentPayload } from "./document-schemas";

type ParsedCreateClinicalDocument = z.output<typeof createClinicalDocumentSchema>;

/**
 * The payload stored with a new document: the request minus what the issuing rules forbid
 * (psychology declarations never reach reception; CID-10 only where allowed and requested).
 */
export function buildIssuedDocumentPayload(
  parsed: ParsedCreateClinicalDocument,
): PersistedDocumentPayload {
  // Psychology declarations are NEVER released to reception (CFP/CRP isolation)
  const effectiveReleasedForReception =
    parsed.documentType === "PSYCHOLOGY_DECLARATION" ? false : parsed.releasedForReception;

  // CFM Res. 2.381/2024 & CFP Res. 06/2019: strip CID-10 on prohibited types or when includeCid10 !== true
  const isCid10Prohibited =
    parsed.documentType === "PSYCHOLOGY_DECLARATION" ||
    (parsed.documentType === "MEDICAL_CERTIFICATE" && parsed.certificateKind === "COMPARECIMENTO");
  const effectiveIncludeCid10 = isCid10Prohibited ? false : parsed.includeCid10 === true;
  const effectiveCid10Code =
    !isCid10Prohibited &&
    effectiveIncludeCid10 &&
    parsed.cid10Code !== undefined &&
    parsed.cid10Code.trim().length > 0
      ? parsed.cid10Code.trim().toUpperCase()
      : undefined;

  return persistedDocumentPayloadSchema.parse({
    schemaVersion: 1,
    ...(parsed.title !== undefined ? { title: parsed.title } : {}),
    body: parsed.body,
    releasedForReception: effectiveReleasedForReception,
    ...(parsed.prescriptionCategory !== undefined
      ? { prescriptionCategory: parsed.prescriptionCategory }
      : {}),
    ...(parsed.continuousUse !== undefined ? { continuousUse: parsed.continuousUse } : {}),
    ...(parsed.certificateKind !== undefined ? { certificateKind: parsed.certificateKind } : {}),
    ...(parsed.companionName !== undefined ? { companionName: parsed.companionName } : {}),
    ...(parsed.companionCpf !== undefined ? { companionCpf: parsed.companionCpf } : {}),
    ...(parsed.requesterName !== undefined ? { requesterName: parsed.requesterName } : {}),
    ...(parsed.followUpPeriod !== undefined ? { followUpPeriod: parsed.followUpPeriod } : {}),
    ...(parsed.examDate !== undefined ? { examDate: parsed.examDate } : {}),
    ...(parsed.equipment !== undefined ? { equipment: parsed.equipment } : {}),
    ...(effectiveCid10Code !== undefined ? { cid10Code: effectiveCid10Code } : {}),
    ...(!isCid10Prohibited && parsed.includeCid10 !== undefined
      ? { includeCid10: effectiveIncludeCid10 }
      : {}),
    ...(parsed.daysOff !== undefined ? { daysOff: parsed.daysOff } : {}),
    ...(parsed.startDate !== undefined ? { startDate: parsed.startDate } : {}),
    ...(parsed.purpose !== undefined ? { purpose: parsed.purpose } : {}),
    ...(parsed.targetSpecialty !== undefined ? { targetSpecialty: parsed.targetSpecialty } : {}),
    ...(parsed.destination !== undefined ? { destination: parsed.destination } : {}),
    ...(parsed.examTitle !== undefined ? { examTitle: parsed.examTitle } : {}),
    ...(parsed.clinicalIndication !== undefined
      ? { clinicalIndication: parsed.clinicalIndication }
      : {}),
    ...(parsed.requestingPhysician !== undefined
      ? { requestingPhysician: parsed.requestingPhysician }
      : {}),
    ...(parsed.technique !== undefined ? { technique: parsed.technique } : {}),
    ...(parsed.findings !== undefined ? { findings: parsed.findings } : {}),
    ...(parsed.impression !== undefined ? { impression: parsed.impression } : {}),
    ...(parsed.items !== undefined ? { items: parsed.items } : {}),
    ...(parsed.exams !== undefined ? { exams: parsed.exams } : {}),
    ...(parsed.attendanceDate !== undefined ? { attendanceDate: parsed.attendanceDate } : {}),
    ...(parsed.startTime !== undefined ? { startTime: parsed.startTime } : {}),
    ...(parsed.endTime !== undefined ? { endTime: parsed.endTime } : {}),
    ...(parsed.observations !== undefined ? { observations: parsed.observations } : {}),
  });
}
