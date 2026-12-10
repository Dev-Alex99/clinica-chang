import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import type { ClinicalRecordDto } from "./api-schemas";

/** The editable content of a prontuário draft, as the autosave compares it. */
export interface SoapDraft {
  readonly subjective: string;
  readonly objective: string;
  readonly assessment: string;
  readonly plan: string;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly specialtyPayload: SpecialtyPayload;
}

export function draftFromRecord(record: ClinicalRecordDto): SoapDraft {
  return {
    subjective: record.subjective ?? "",
    objective: record.objective ?? "",
    assessment: record.assessment ?? "",
    plan: record.plan ?? "",
    primaryCid10Code: record.primaryCid10Code,
    secondaryCid10Codes: record.secondaryCid10Codes,
    ciap2Codes: record.ciap2Codes,
    specialtyPayload: record.specialtyPayload,
  };
}

/** Key order must match `draftFromRecord` so equal content serializes identically. */
export function serializeDraft(draft: SoapDraft): string {
  return JSON.stringify(draft);
}
