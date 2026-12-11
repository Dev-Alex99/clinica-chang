import type { SpecialtyPayload, VitalsInput } from "@/lib/clinical/clinical-schemas";
import type { CopyForwardProvenance } from "@/lib/clinical/copy-forward";
import { createDefaultSpecialtyPayload } from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { isFormEnginePayload, isVersionedPayload } from "@/lib/clinical/versioned-payload";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import type { VitalsField } from "@/lib/clinical/vital-sign-codes";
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
  /** The "Sinais vitais" section of O, common to every medical specialty. */
  readonly vitalSigns: VitalsInput;
  readonly specialtyPayload: SpecialtyPayload;
  /** Sections copied from the last consultation (spec 03, D7); saved with the next PATCH. */
  readonly copyForward: CopyForwardProvenance | null;
}

/** The numeric vital signs of a stored snapshot; anything else in it is left behind. */
export function vitalsFromSnapshot(
  snapshot: Readonly<Record<string, unknown>> | null | undefined,
): VitalsInput {
  const vitals: Partial<Record<VitalsField, number>> = {};
  for (const code of VITAL_SIGN_CODES) {
    const { field } = VITAL_SIGN_DEFINITIONS[code];
    const value = snapshot?.[field];
    if (typeof value === "number" && Number.isFinite(value)) {
      vitals[field] = value;
    }
  }
  return vitals;
}

function hasAnyVitalSign(vitals: VitalsInput): boolean {
  return Object.values(vitals).some((value) => typeof value === "number");
}

/** The payload without the legacy Clínica Geral `vitals`, which the workspace no longer writes. */
function withoutLegacyVitals(payload: SpecialtyPayload): SpecialtyPayload {
  if (
    payload.specialty !== "CLINICA_GERAL" ||
    isVersionedPayload(payload) ||
    payload.vitals === undefined
  ) {
    return payload;
  }
  const { specialty, schemaVersion, physicalExam, followUpDays } = payload;
  return { specialty, schemaVersion, physicalExam, followUpDays };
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
    // Drafts saved before spec 03 kept the vital signs in the Clínica Geral payload.
    vitalSigns: vitalsFromSnapshot(
      record.vitalSigns ??
        ("vitals" in record.specialtyPayload ? record.specialtyPayload.vitals : null),
    ),
    specialtyPayload: withoutLegacyVitals(record.specialtyPayload),
    copyForward: record.copyForward ?? null,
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
    vitalSigns: {},
    specialtyPayload: createDefaultSpecialtyPayload(formKey),
    copyForward: null,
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
    specialtyPayload: withoutLegacyVitals(draft.specialtyPayload),
    vitalSigns: hasAnyVitalSign(draft.vitalSigns) ? draft.vitalSigns : null,
  };
}

/**
 * The local payload plus the values the server preloaded when it created the prontuário (history
 * fields, spec 04 OD5) that the doctor has not filled since; the same payload when there are none.
 */
export function withPreloadedValues(
  local: SpecialtyPayload,
  saved: SpecialtyPayload,
): SpecialtyPayload {
  if (
    !isFormEnginePayload(local) ||
    !isFormEnginePayload(saved) ||
    local.specialty !== saved.specialty ||
    local.schemaVersion !== saved.schemaVersion
  ) {
    return local;
  }
  const preloaded = Object.entries(saved.values).filter(([id]) => local.values[id] === undefined);
  return preloaded.length === 0
    ? local
    : { ...local, values: { ...Object.fromEntries(preloaded), ...local.values } };
}

/** The "Retorno em (dias)" of the draft's clinical form, when it has one (Clínica Geral v1 and v2). */
export function draftFollowUpDays(draft: SoapDraft): number | null {
  const payload = draft.specialtyPayload;
  if (payload.specialty !== "CLINICA_GERAL") {
    return null;
  }
  const days = !isVersionedPayload(payload) ? payload.followUpDays : payload.values["followUpDays"];
  return typeof days === "number" ? days : null;
}
