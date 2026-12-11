import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { createDefaultSpecialtyPayload } from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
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

/** The draft of an encounter without a prontuário yet. */
export function emptyDraft(formKey: MedicalFormKey): SoapDraft {
  return {
    subjective: "",
    objective: "",
    assessment: "",
    plan: "",
    primaryCid10Code: null,
    secondaryCid10Codes: [],
    ciap2Codes: [],
    specialtyPayload: createDefaultSpecialtyPayload(formKey),
  };
}

/** The editable fields of `POST`/`PATCH /api/v1/clinical-records`, built from the draft. */
export function recordPayloadFromDraft(draft: SoapDraft) {
  const textOrNull = (text: string): string | null => (text.trim().length > 0 ? text : null);
  return {
    subjective: textOrNull(draft.subjective),
    objective: textOrNull(draft.objective),
    assessment: textOrNull(draft.assessment),
    plan: textOrNull(draft.plan),
    primaryCid10Code: draft.primaryCid10Code,
    secondaryCid10Codes: [...draft.secondaryCid10Codes],
    ciap2Codes: [...draft.ciap2Codes],
    specialtyPayload: draft.specialtyPayload,
    vitalSigns:
      draft.specialtyPayload.specialty === "CLINICA_GERAL"
        ? (draft.specialtyPayload.vitals ?? null)
        : null,
  };
}
